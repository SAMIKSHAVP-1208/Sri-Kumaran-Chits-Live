import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { and, eq, sql } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import {
  adminInvitations,
  customers,
  membershipCustomers,
  profiles,
  uploadedFiles,
} from './src/db/schema.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import adminRoutes from './src/server/adminRoutes.ts';
import customerRoutes from './src/server/customerRoutes.ts';
import {
  getOrCreateBusinessSettings,
  handleDbError,
  isValidUuid,
  recordAuditLog,
} from './src/server/helpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env['PORT'] || 3000);

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Basic security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Public business branding settings (logo, name, tagline)
  app.get('/api/settings/public', async (_req, res) => {
    try {
      const settings = await getOrCreateBusinessSettings();
      res.json({ settings });
    } catch (error) {
      handleDbError(res, error, 'Unable to load business branding.');
    }
  });

  // Auth profile sync (creates profile atomically on first sign-in)
  app.post('/api/auth/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = (req.user!.email ?? '').trim().toLowerCase();
      const displayName = (req.user!.name ?? '').trim();
      const body = req.body as {
        portal?: 'admin' | 'customer';
        fullName?: string;
        phone?: string;
        registrationNote?: string;
      };

      const fullName = String(body.fullName ?? '').trim() || displayName || email.split('@')[0] || 'User';
      const phone = String(body.phone ?? '').trim();
      const registrationNote = String(body.registrationNote ?? '').trim();

      const result = await db.transaction(async (tx) => {
        const existingRows = await tx
          .select()
          .from(profiles)
          .where(eq(profiles.uid, uid))
          .limit(1);

        if (existingRows[0]) {
          const existing = existingRows[0];
          const updateFields: Partial<typeof profiles.$inferInsert> = {
            email,
            updatedAt: new Date(),
          };
          if (existing.status === 'pending' && existing.role === 'customer') {
            if (body.fullName && body.fullName.trim()) updateFields.fullName = body.fullName.trim();
            if (body.phone !== undefined) updateFields.phone = phone;
            if (body.registrationNote !== undefined) updateFields.registrationNote = registrationNote;
          }
          const [updated] = await tx
            .update(profiles)
            .set(updateFields)
            .where(eq(profiles.id, existing.id))
            .returning();
          return { profile: updated, bootstrappedOwner: false };
        }

        // Check pre-authorized admin/owner invitation by email
        const [invite] = await tx
          .select()
          .from(adminInvitations)
          .where(and(sql`lower(${adminInvitations.email}) = ${email}`, eq(adminInvitations.isActive, true)))
          .limit(1);

        let role: 'owner' | 'admin' | 'customer' = 'customer';
        let status: 'active' | 'pending' = 'pending';
        let bootstrappedOwner = false;

        if (invite) {
          role = invite.role === 'owner' ? 'owner' : 'admin';
          status = 'active';
          await tx
            .update(adminInvitations)
            .set({ isActive: false })
            .where(eq(adminInvitations.id, invite.id));
        } else if (body.portal === 'admin') {
          // Lock advisory key so only the very first admin sign-in bootstraps the Owner account
          await tx.execute(sql`SELECT pg_advisory_xact_lock(7249011)`);
          const owners = await tx
            .select({ id: profiles.id })
            .from(profiles)
            .where(eq(profiles.role, 'owner'))
            .limit(1);
          if (owners.length === 0) {
            role = 'owner';
            status = 'active';
            bootstrappedOwner = true;
          }
        }

        const [inserted] = await tx
          .insert(profiles)
          .values({
            uid,
            email,
            fullName: invite?.fullName || fullName,
            phone,
            role,
            status,
            registrationNote,
          })
          .onConflictDoUpdate({
            target: profiles.uid,
            set: { email, updatedAt: new Date() },
          })
          .returning();

        return { profile: inserted, bootstrappedOwner };
      });

      if (result.bootstrappedOwner) {
        await recordAuditLog({
          actor: result.profile,
          action: 'BOOTSTRAP_OWNER',
          entityType: 'profile',
          entityId: result.profile.id,
          summary: `Initialized Owner account for ${result.profile.email}.`,
        });
      }

      let customerName: string | null = null;
      if (result.profile.customerId) {
        const [c] = await db
          .select({ fullName: customers.fullName })
          .from(customers)
          .where(eq(customers.id, result.profile.customerId))
          .limit(1);
        customerName = c?.fullName ?? null;
      }

      res.json({ profile: { ...result.profile, customerName } });
    } catch (error) {
      handleDbError(res, error, 'Unable to synchronize user profile.');
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!req.profile) {
        res.json({ profile: null });
        return;
      }
      let customerName: string | null = null;
      if (req.profile.customerId) {
        const [c] = await db
          .select({ fullName: customers.fullName })
          .from(customers)
          .where(eq(customers.id, req.profile.customerId))
          .limit(1);
        customerName = c?.fullName ?? null;
      }
      res.json({ profile: { ...req.profile, customerName } });
    } catch (error) {
      handleDbError(res, error, 'Unable to fetch user profile.');
    }
  });

  // Authorized file delivery (public for logo; strict membership check for payment receipts & payout proofs)
  app.get('/api/files/:id', async (req, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!isValidUuid(id)) {
        res.status(400).json({ error: 'Invalid document reference.' });
        return;
      }

      const [file] = await db.select().from(uploadedFiles).where(eq(uploadedFiles.id, id)).limit(1);
      if (!file) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      if (file.category !== 'logo') {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          res.status(401).json({ error: 'Authentication required to view this document.' });
          return;
        }
        const token = authHeader.slice('Bearer '.length).trim();
        let uid: string;
        try {
          const decoded = await adminAuth.verifyIdToken(token);
          uid = decoded.uid;
        } catch {
          res.status(401).json({ error: 'Invalid authentication token.' });
          return;
        }

        const [profile] = await db
          .select()
          .from(profiles)
          .where(eq(profiles.uid, uid))
          .limit(1);

        if (!profile || profile.status !== 'active') {
          res.status(403).json({ error: 'Access denied.' });
          return;
        }

        const isAdmin = profile.role === 'owner' || profile.role === 'admin';
        if (!isAdmin) {
          if (!profile.customerId || !file.membershipId) {
            res.status(403).json({ error: 'You do not have permission to view this document.' });
            return;
          }
          const [memberLink] = await db
            .select({ id: membershipCustomers.id })
            .from(membershipCustomers)
            .where(
              and(
                eq(membershipCustomers.membershipId, file.membershipId),
                eq(membershipCustomers.customerId, profile.customerId),
              ),
            )
            .limit(1);
          if (!memberLink) {
            res.status(403).json({ error: 'You do not have permission to view this document.' });
            return;
          }
        }
      }

      const buffer = Buffer.from(file.dataBase64, 'base64');
      const disposition = req.query['download'] === '1' ? 'attachment' : 'inline';
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `${disposition}; filename="${file.fileName}"`);
      if (file.category === 'logo') {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      } else {
        res.setHeader('Cache-Control', 'private, no-store');
      }
      res.send(buffer);
    } catch (error) {
      handleDbError(res, error, 'Unable to load requested document.');
    }
  });

  app.use('/api/admin', adminRoutes);
  app.use('/api/customer', customerRoutes);

  // Unknown API route returns JSON 404 instead of SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sri Kumaran Chits server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

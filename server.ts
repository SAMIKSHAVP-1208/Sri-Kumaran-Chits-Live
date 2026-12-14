import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import {
  adminInvitations,
  chitGroups,
  customers,
  membershipCustomers,
  memberships,
  profiles,
  uploadedFiles,
} from './src/db/schema.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { requireAdmin, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import adminRoutes, {
  handleDeleteCustomer,
  handleReassignSlot,
} from './src/server/adminRoutes.ts';
import customerRoutes from './src/server/customerRoutes.ts';
import {
  getOrCreateBusinessSettings,
  handleDbError,
  isValidUuid,
  normalizePhoneDigits,
  recordAuditLog,
} from './src/server/helpers.ts';

async function findMatchingActiveCustomer(
  queryDb: Pick<typeof db, 'select'>,
  email: string,
  phone: string,
): Promise<{ id: string; fullName: string; phone: string } | null> {
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail) {
    const [byEmail] = await queryDb
      .select({ id: customers.id, fullName: customers.fullName, phone: customers.phone })
      .from(customers)
      .where(and(eq(customers.isActive, true), sql`lower(trim(${customers.email})) = ${cleanEmail}`))
      .limit(1);
    if (byEmail) return byEmail;
  }

  const normalizedPhone = normalizePhoneDigits(phone);
  if (normalizedPhone) {
    const activeCustomers = await queryDb
      .select({ id: customers.id, fullName: customers.fullName, phone: customers.phone })
      .from(customers)
      .where(eq(customers.isActive, true));
    const byPhone = activeCustomers.find((c) => normalizePhoneDigits(c.phone) === normalizedPhone);
    if (byPhone) return byPhone;
  }

  return null;
}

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

  // Public read-only active chit groups summary for Customer Sign Up (zero PII)
  app.get('/api/public/chit-groups', async (_req, res) => {
    try {
      const groups = await db
        .select({
          id: chitGroups.id,
          name: chitGroups.name,
          chitType: chitGroups.chitType,
          chitAmount: chitGroups.chitAmount,
          durationMonths: chitGroups.durationMonths,
          totalSlots: chitGroups.totalSlots,
          startDate: chitGroups.startDate,
          status: chitGroups.status,
        })
        .from(chitGroups)
        .where(
          and(
            eq(chitGroups.isArchived, false),
            inArray(chitGroups.status, ['Upcoming', 'Registration Open', 'Active']),
          ),
        )
        .orderBy(asc(chitGroups.startDate), asc(chitGroups.name));

      const groupIds = groups.map((g) => g.id);
      const occupiedRows = groupIds.length
        ? await db
            .select({ chitGroupId: memberships.chitGroupId })
            .from(memberships)
            .where(
              and(inArray(memberships.chitGroupId, groupIds), ne(memberships.status, 'Withdrawn')),
            )
        : [];

      const filledMap = new Map<string, number>();
      for (const row of occupiedRows) {
        filledMap.set(row.chitGroupId, (filledMap.get(row.chitGroupId) ?? 0) + 1);
      }

      res.json({
        chitGroups: groups.map((g) => {
          const chitType = g.chitType === 'fixed' ? 'fixed' : 'auction';
          const filledSlots = filledMap.get(g.id) ?? 0;
          return {
            id: g.id,
            name: g.name,
            chitType,
            chitTypeLabel: chitType === 'fixed' ? 'Fixed' : 'Auction',
            chitAmount: g.chitAmount,
            durationMonths: g.durationMonths,
            totalSlots: g.totalSlots,
            filledSlots,
            openSlots: Math.max(0, g.totalSlots - filledSlots),
            startDate: g.startDate,
            status: g.status,
          };
        }),
      });
    } catch (error) {
      handleDbError(res, error, 'Unable to load available chit groups.');
    }
  });

  // Check whether an email already has an authentication account (used to guide unregistered email logins to Sign Up)
  app.post('/api/auth/check-email', async (req, res) => {
    try {
      const email = String((req.body as { email?: unknown })?.email ?? '')
        .trim()
        .toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Enter a valid email address.' });
        return;
      }

      try {
        const userRecord = await adminAuth.getUserByEmail(email);
        const providerIds = userRecord.providerData.map((p) => p.providerId);
        res.json({
          exists: true,
          hasPasswordProvider: providerIds.includes('password'),
          hasGoogleProvider: providerIds.includes('google.com'),
        });
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code === 'auth/user-not-found') {
          res.json({
            exists: false,
            hasPasswordProvider: false,
            hasGoogleProvider: false,
          });
          return;
        }
        throw err;
      }
    } catch (error) {
      handleDbError(res, error, 'Unable to verify email registration status.');
    }
  });

  // Auth profile sync (creates profile atomically on first sign-in or guides unregistered login attempts to Sign Up)
  app.post('/api/auth/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = (req.user!.email ?? '').trim().toLowerCase();
      const displayName = (req.user!.name ?? '').trim();
      const body = req.body as {
        portal?: 'admin' | 'customer';
        intent?: 'login' | 'signup';
        fullName?: string;
        phone?: string;
        registrationNote?: string;
        requestedChitGroupId?: string | null;
        requestedSlotType?: string | null;
      };

      const intent = body.intent === 'login' ? 'login' : 'signup';
      const fullName = String(body.fullName ?? '').trim() || displayName || email.split('@')[0] || 'User';
      const tokenPhone = String(req.user!.phone_number ?? '').trim();
      const phone = String(body.phone ?? '').trim() || tokenPhone;
      const registrationNote = String(body.registrationNote ?? '').trim();

      const hasGroupField = body.requestedChitGroupId !== undefined;
      const rawGroupId =
        typeof body.requestedChitGroupId === 'string' ? body.requestedChitGroupId.trim() : '';
      let validatedGroupId: string | null = null;
      if (rawGroupId) {
        if (!isValidUuid(rawGroupId)) {
          res.status(400).json({ error: 'Selected chit group is invalid.' });
          return;
        }
        const [groupExists] = await db
          .select({ id: chitGroups.id })
          .from(chitGroups)
          .where(and(eq(chitGroups.id, rawGroupId), eq(chitGroups.isArchived, false)))
          .limit(1);
        if (!groupExists) {
          res.status(400).json({ error: 'Selected chit group was not found.' });
          return;
        }
        validatedGroupId = groupExists.id;
      }

      const hasSlotTypeField = body.requestedSlotType !== undefined;
      let validatedSlotType: 'full' | 'joint' | null = null;
      if (body.requestedSlotType === 'full' || body.requestedSlotType === 'joint') {
        validatedSlotType = body.requestedSlotType;
      } else if (body.requestedSlotType !== undefined && body.requestedSlotType !== null && body.requestedSlotType !== '') {
        res.status(400).json({ error: 'Slot type must be Full Slot or Joint (50/50) Slot.' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const existingRows = await tx
          .select()
          .from(profiles)
          .where(eq(profiles.uid, uid))
          .limit(1);

        if (existingRows[0]) {
          const existing = existingRows[0];
          const effectivePhone = phone || existing.phone || '';
          const updateFields: Partial<typeof profiles.$inferInsert> = {
            email,
            updatedAt: new Date(),
          };
          let autoLinkedCustomerName: string | null = null;

          if (existing.status === 'pending' && existing.role === 'customer') {
            if (body.fullName && body.fullName.trim()) updateFields.fullName = body.fullName.trim();
            if (body.phone !== undefined) updateFields.phone = phone;
            if (body.registrationNote !== undefined) updateFields.registrationNote = registrationNote;
            if (hasGroupField) updateFields.requestedChitGroupId = validatedGroupId;
            if (hasSlotTypeField) updateFields.requestedSlotType = validatedSlotType;

            if (!existing.customerId) {
              const matched = await findMatchingActiveCustomer(tx, email, effectivePhone);
              if (matched) {
                updateFields.customerId = matched.id;
                updateFields.status = 'active';
                updateFields.role = 'customer';
                updateFields.fullName = matched.fullName || existing.fullName || fullName;
                updateFields.phone = matched.phone || effectivePhone;
                autoLinkedCustomerName = matched.fullName;
              }
            }
          }
          const [updated] = await tx
            .update(profiles)
            .set(updateFields)
            .where(eq(profiles.id, existing.id))
            .returning();
          return {
            profile: updated,
            needsSignUp: false,
            bootstrappedOwner: false,
            autoLinkedCustomerName,
          };
        }

        // Check pre-authorized admin/owner invitation by email
        const [invite] = await tx
          .select()
          .from(adminInvitations)
          .where(and(sql`lower(${adminInvitations.email}) = ${email}`, eq(adminInvitations.isActive, true)))
          .limit(1);

        let role: 'owner' | 'admin' | 'customer' = 'customer';
        let status: 'active' | 'pending' = 'pending';
        let customerId: string | null = null;
        let resolvedFullName = invite?.fullName || fullName;
        let resolvedPhone = phone;
        let bootstrappedOwner = false;
        let autoLinkedCustomerName: string | null = null;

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

        // Instant auto-join: match customer sign-ins against pre-registered active Member records
        if (role === 'customer' && !customerId) {
          const matched = await findMatchingActiveCustomer(tx, email, phone);
          if (matched) {
            customerId = matched.id;
            status = 'active';
            resolvedFullName = matched.fullName || resolvedFullName;
            resolvedPhone = matched.phone || resolvedPhone;
            autoLinkedCustomerName = matched.fullName;
          }
        }

        // On explicit Log In attempts, do not create an unverified pending profile yet if the email
        // is completely unregistered and did not match an admin invite, owner bootstrap, or enrolled customer.
        if (intent === 'login' && role === 'customer' && !customerId) {
          return {
            profile: null,
            needsSignUp: true,
            bootstrappedOwner: false,
            autoLinkedCustomerName: null,
          };
        }

        const [inserted] = await tx
          .insert(profiles)
          .values({
            uid,
            email,
            fullName: resolvedFullName,
            phone: resolvedPhone,
            role,
            status,
            customerId,
            requestedChitGroupId: role === 'customer' ? validatedGroupId : null,
            requestedSlotType: role === 'customer' ? validatedSlotType : null,
            registrationNote,
          })
          .onConflictDoUpdate({
            target: profiles.uid,
            set: { email, updatedAt: new Date() },
          })
          .returning();

        return {
          profile: inserted,
          needsSignUp: false,
          bootstrappedOwner,
          autoLinkedCustomerName,
        };
      });

      if (result.needsSignUp || !result.profile) {
        res.json({
          profile: null,
          needsSignUp: true,
          email,
          displayName,
        });
        return;
      }

      if (result.bootstrappedOwner) {
        await recordAuditLog({
          actor: result.profile,
          action: 'BOOTSTRAP_OWNER',
          entityType: 'profile',
          entityId: result.profile.id,
          summary: `Initialized Owner account for ${result.profile.email}.`,
        });
      }

      if (result.autoLinkedCustomerName) {
        await recordAuditLog({
          actor: result.profile,
          action: 'AUTO_LINK_CUSTOMER',
          entityType: 'profile',
          entityId: result.profile.id,
          summary: `Automatically linked customer login ${result.profile.email} to pre-registered member "${result.autoLinkedCustomerName}".`,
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

      res.json({ profile: { ...result.profile, customerName }, needsSignUp: false });
    } catch (error) {
      handleDbError(res, error, 'Unable to synchronize user profile.');
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      let currentProfile = req.profile ?? null;
      if (!currentProfile) {
        res.json({ profile: null });
        return;
      }

      // If still pending and unlinked, check whether an admin has registered their email or phone
      if (
        currentProfile.role === 'customer' &&
        currentProfile.status === 'pending' &&
        !currentProfile.customerId
      ) {
        const matched = await findMatchingActiveCustomer(
          db,
          currentProfile.email || req.user?.email || '',
          currentProfile.phone || req.user?.phone_number || '',
        );
        if (matched) {
          const [activated] = await db
            .update(profiles)
            .set({
              customerId: matched.id,
              status: 'active',
              role: 'customer',
              fullName: matched.fullName || currentProfile.fullName,
              phone: matched.phone || currentProfile.phone,
              updatedAt: new Date(),
            })
            .where(eq(profiles.id, currentProfile.id))
            .returning();
          if (activated) {
            currentProfile = activated;
            await recordAuditLog({
              actor: activated,
              action: 'AUTO_LINK_CUSTOMER',
              entityType: 'profile',
              entityId: activated.id,
              summary: `Automatically linked customer login ${activated.email} to pre-registered member "${matched.fullName}".`,
            });
          }
        }
      }

      let customerName: string | null = null;
      if (currentProfile.customerId) {
        const [c] = await db
          .select({ fullName: customers.fullName })
          .from(customers)
          .where(eq(customers.id, currentProfile.customerId))
          .limit(1);
        customerName = c?.fullName ?? null;
      }
      res.json({ profile: { ...currentProfile, customerName } });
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
  app.patch('/api/enrollments/:id', requireAuth, requireAdmin, handleReassignSlot);
  app.patch(
    '/api/chit-groups/:groupId/members/:enrollmentId',
    requireAuth,
    requireAdmin,
    handleReassignSlot,
  );
  app.delete('/api/members/:id', requireAuth, requireAdmin, handleDeleteCustomer);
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

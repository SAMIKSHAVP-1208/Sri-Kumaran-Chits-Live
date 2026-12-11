import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { profiles } from '../db/schema.ts';

export interface ProfileRecord {
  id: string;
  uid: string;
  email: string;
  fullName: string;
  phone: string;
  role: string;
  status: string;
  customerId: string | null;
  registrationNote: string;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  profile?: ProfileRecord;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is empty.' });
    return;
  }

  try {
    req.user = await adminAuth.verifyIdToken(token);
    const rows = await db
      .select({
        id: profiles.id,
        uid: profiles.uid,
        email: profiles.email,
        fullName: profiles.fullName,
        phone: profiles.phone,
        role: profiles.role,
        status: profiles.status,
        customerId: profiles.customerId,
        registrationNote: profiles.registrationNote,
      })
      .from(profiles)
      .where(eq(profiles.uid, req.user.uid))
      .limit(1);

    if (rows[0]) {
      req.profile = rows[0];
    }
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
};

export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const p = req.profile;
  if (!p || p.status !== 'active' || (p.role !== 'owner' && p.role !== 'admin')) {
    res.status(403).json({ error: 'Admin authorization is required for this action.' });
    return;
  }
  next();
};

export const requireOwner = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const p = req.profile;
  if (!p || p.status !== 'active' || p.role !== 'owner') {
    res.status(403).json({ error: 'Owner authorization is required for this action.' });
    return;
  }
  next();
};

export const requireActiveCustomer = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  const p = req.profile;
  if (!p || p.status !== 'active' || p.role !== 'customer' || !p.customerId) {
    res.status(403).json({ error: 'An approved and linked customer profile is required.' });
    return;
  }
  next();
};

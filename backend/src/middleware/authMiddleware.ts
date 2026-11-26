import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import Trainer from '../models/Trainer';

const JWT_SECRET = process.env.JWT_SECRET || 'your_access_token_secret';

export interface AuthRequest extends Request {
    user?: {
        id: string;
        role: string;
        name: string;
    };
}

export const authMiddleware = async (req: AuthRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) return res.status(401).json({ message: 'Access Token required' });

    try {
        const decoded: any = jwt.verify(token, JWT_SECRET);

        // Verify trainer still has at least one non-revoked, non-expired active device session
        const now = new Date();
        const trainer = await Trainer.findById(decoded.id);
        if (!trainer) return res.status(401).json({ message: 'Trainer not found' });

        const hasActiveSession = trainer.refreshTokens.some(
            e => !e.revokedAt && e.expiresAt > now
        );
        if (!hasActiveSession) {
            return res.status(401).json({ message: 'Session expired or logged out' });
        }

        // Use the stored values rather than the token payload, so a role change takes effect
        // immediately instead of when the current access token expires.
        req.user = { id: trainer._id.toString(), role: trainer.role, name: trainer.name };
        next();
    } catch (err: any) {
        console.warn(`[Auth] Access Token failed for ${req.path}: ${err.message}`);
        return res.status(401).json({ message: 'Invalid or Expired Access Token' });
    }
};

export const roleMiddleware = (roles: string[]) => {
    return (req: AuthRequest, res: Response, next: NextFunction) => {
        if (!req.user || !roles.includes(req.user.role)) {
            return res.status(403).json({ message: 'Forbidden: Insufficient permissions' });
        }
        next();
    };
};

import { Request, Response } from 'express';
import Trainer from '../models/Trainer';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';

const JWT_SECRET = process.env.JWT_SECRET || 'your_access_token_secret';
const REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET || 'your_refresh_token_secret';
const REFRESH_TOKEN_DAYS = 30;
const MAX_DEVICES = 10;

export const generateTokens = (trainerId: string, role: string) => {
    const accessToken = jwt.sign({ id: trainerId, role }, JWT_SECRET, { expiresIn: '15m' });
    // A unique jti keeps every issued refresh token distinct. Without it, two refreshes landing in
    // the same second produced a byte-identical JWT (same payload, same second-resolution iat,
    // same signature), so the stored token was "rotated" to itself and the previous token kept
    // working — which defeats the reuse detection that rotation is there to provide.
    const refreshToken = jwt.sign({ id: trainerId }, REFRESH_TOKEN_SECRET, {
        expiresIn: `${REFRESH_TOKEN_DAYS}d`,
        jwtid: randomUUID(),
    });
    return { accessToken, refreshToken };
};

const expiresInDays = (days: number): Date => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d;
};

export const registerTrainer = async (req: Request, res: Response) => {
    try {
        const { name, password } = req.body;
        if (!name || !password) return res.status(400).json({ message: 'name and password are required' });

        const existingTrainer = await Trainer.findOne({ name });
        if (existingTrainer) return res.status(400).json({ message: 'Trainer already exists' });

        const hashedPassword = await bcrypt.hash(password, 10);
        // Role is never taken from the request: self-registration always creates a plain trainer.
        // Staff accounts are promoted server-side (database or a future admin-only route).
        const trainer = new Trainer({ name, password: hashedPassword, role: 'trainer' });
        await trainer.save();

        res.status(201).json({ message: 'Trainer registered successfully' });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const loginTrainer = async (req: Request, res: Response) => {
    try {
        const { name, password, deviceId } = req.body;
        if (!deviceId) return res.status(400).json({ message: 'deviceId is required' });

        const trainer = await Trainer.findOne({ name });
        if (!trainer) return res.status(400).json({ message: 'Invalid credentials' });

        const isMatch = await bcrypt.compare(password, trainer.password);
        if (!isMatch) return res.status(400).json({ message: 'Invalid credentials' });

        const now = new Date();

        // Prune entries that are fully expired (expiresAt past) AND either revoked or not seen in 30d
        trainer.refreshTokens = trainer.refreshTokens.filter(e => e.expiresAt > now);

        // Check for existing entry for this device (alive within 30d — even if revoked)
        const existingIdx = trainer.refreshTokens.findIndex(e => e.deviceId === deviceId);

        const { accessToken, refreshToken } = generateTokens(trainer._id.toString(), trainer.role);

        if (existingIdx !== -1) {
            // Renew (slide) the existing entry regardless of revoked status
            trainer.refreshTokens[existingIdx] = {
                token: refreshToken,
                deviceId,
                createdAt: trainer.refreshTokens[existingIdx].createdAt, // preserve original login date
                expiresAt: expiresInDays(REFRESH_TOKEN_DAYS), // slide expiry
                revokedAt: undefined, // clear any revocation
            };
        } else {
            // New device — add entry, cap to MAX_DEVICES by removing oldest
            trainer.refreshTokens.push({
                token: refreshToken,
                deviceId,
                createdAt: now,
                expiresAt: expiresInDays(REFRESH_TOKEN_DAYS),
            });
            if (trainer.refreshTokens.length > MAX_DEVICES) {
                trainer.refreshTokens.sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());
                trainer.refreshTokens.shift(); // Remove soonest-expiring (oldest)
            }
        }

        await trainer.save();

        res.json({
            token: accessToken,
            refreshToken,
            trainer: { id: trainer._id.toString(), name: trainer.name, role: trainer.role, excludedTrainers: trainer.excludedTrainers }
        });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const refreshToken = async (req: Request, res: Response) => {
    try {
        const { refreshToken, deviceId } = req.body;
        if (!refreshToken) return res.status(401).json({ message: 'Refresh Token required' });
        if (!deviceId) return res.status(400).json({ message: 'deviceId is required' });

        const now = new Date();

        // Find trainer with a matching token entry for this device
        const trainer = await Trainer.findOne({
            'refreshTokens': {
                $elemMatch: { token: refreshToken, deviceId, revokedAt: { $exists: false } }
            }
        });
        if (!trainer) {
            console.error(`[Auth] Refresh failed: Invalid/revoked token for device ${deviceId}`);
            return res.status(403).json({ message: 'Invalid or revoked Refresh Token' });
        }

        const entryIdx = trainer.refreshTokens.findIndex(
            e => e.token === refreshToken && e.deviceId === deviceId
        );
        if (entryIdx === -1) return res.status(403).json({ message: 'Token not found' });

        const entry = trainer.refreshTokens[entryIdx];
        if (entry.expiresAt <= now) {
            // Expired — remove and reject
            trainer.refreshTokens.splice(entryIdx, 1);
            await trainer.save();
            return res.status(403).json({ message: 'Refresh Token expired' });
        }

        // Verify JWT signature
        try {
            jwt.verify(refreshToken, REFRESH_TOKEN_SECRET);
        } catch {
            trainer.refreshTokens.splice(entryIdx, 1);
            await trainer.save();
            return res.status(403).json({ message: 'Invalid Refresh Token' });
        }

        // Rotate: issue new tokens, slide expiry
        const { accessToken, refreshToken: newRefreshToken } = generateTokens(trainer._id.toString(), trainer.role);

        trainer.refreshTokens[entryIdx] = {
            token: newRefreshToken,
            deviceId,
            createdAt: entry.createdAt,
            expiresAt: expiresInDays(REFRESH_TOKEN_DAYS),
            revokedAt: undefined
        };
        trainer.markModified('refreshTokens');
        await trainer.save();

        res.json({
            token: accessToken,
            refreshToken: newRefreshToken,
            trainer: { id: trainer._id.toString(), name: trainer.name, role: trainer.role, excludedTrainers: trainer.excludedTrainers }
        });
    } catch (error: any) {
        console.error(`[Auth] Refresh error:`, error);
        res.status(500).json({ message: error.message });
    }
};

export const logoutTrainer = async (req: Request, res: Response) => {
    try {
        const { refreshToken, deviceId } = req.body;
        if (!deviceId) return res.status(400).json({ message: 'deviceId is required' });

        // Mark the device token as revoked (keep entry for re-login detection within 30d)
        await Trainer.findOneAndUpdate(
            { 'refreshTokens': { $elemMatch: { token: refreshToken, deviceId } } },
            { $set: { 'refreshTokens.$.revokedAt': new Date() } }
        );

        res.json({ message: 'Logged out successfully' });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const changePassword = async (req: Request, res: Response) => {
    try {
        const { oldPassword, newPassword } = req.body;
        const trainerId = (req as any).user.id;

        const trainer = await Trainer.findById(trainerId);
        if (!trainer) return res.status(404).json({ message: 'Trainer not found' });

        const isMatch = await bcrypt.compare(oldPassword, trainer.password);
        if (!isMatch) return res.status(400).json({ message: 'Invalid old password' });

        trainer.password = await bcrypt.hash(newPassword, 10);
        await trainer.save();

        res.json({ message: 'Password changed successfully' });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const updateSettings = async (req: Request, res: Response) => {
    try {
        const { excludedTrainers } = req.body;
        const trainerId = (req as any).user.id;

        const trainer = await Trainer.findByIdAndUpdate(
            trainerId,
            { $set: { excludedTrainers } },
            { new: true }
        );

        if (!trainer) return res.status(404).json({ message: 'Trainer not found' });

        res.json({ 
            message: 'Settings updated successfully',
            excludedTrainers: trainer.excludedTrainers 
        });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const getAllTrainers = async (req: Request, res: Response) => {
    try {
        const trainers = await Trainer.find().select('-password -refreshToken -refreshTokens');
        res.json(trainers);
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};


import mongoose, { Schema, Document } from 'mongoose';

export interface IRefreshTokenEntry {
    token: string;
    deviceId: string;
    createdAt: Date;
    expiresAt: Date;
    revokedAt?: Date;
}

export interface ITrainer extends Document {
    name: string;
    password: string;
    role: 'trainer' | 'moderator' | 'admin';
    refreshToken?: string; // Legacy — no longer written
    refreshTokens: IRefreshTokenEntry[];
    excludedTrainers: string[];
}

const RefreshTokenEntrySchema = new Schema<IRefreshTokenEntry>(
    {
        token: { type: String, required: true },
        deviceId: { type: String, required: true },
        createdAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
        revokedAt: { type: Date },
    },
    { _id: false }
);

const TrainerSchema: Schema = new Schema({
    name: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    role: { type: String, enum: ['trainer', 'moderator', 'admin'], default: 'trainer' },
    refreshToken: { type: String }, // Legacy field — kept for backward compat, no longer written
    refreshTokens: { type: [RefreshTokenEntrySchema], default: [] },
    excludedTrainers: { type: [String], default: [] }
});

export default mongoose.model<ITrainer>('Trainer', TrainerSchema);

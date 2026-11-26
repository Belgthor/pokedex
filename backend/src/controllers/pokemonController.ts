import { Request, Response } from 'express';
import Pokemon from '../models/Pokemon';
import type { AuthRequest } from '../middleware/authMiddleware';

/** Roles allowed to edit any Pokemon document. */
const STAFF_ROLES = ['admin', 'moderator'];

/** Trainer sub-document flags a trainer may toggle on their own entry. */
const TRAINER_FLAG_FIELDS = [
    'shiny', 'perfect', 'lucky', 'xxl', 'xxs', 'mega', 'dmax', 'gmax',
    'shadow', 'purified', 'maleHundo', 'femaleHundo', 'unknownHundo', 'costume',
] as const;

/** Top-level fields a client may echo back unchanged without failing the ownership check. */
const NON_EDITABLE_FIELDS = new Set(['_id', 'id', 'trainer', '__v', 'createdAt', 'updatedAt']);

const normalise = (value: unknown) => (value instanceof Date ? value.toISOString() : value ?? null);

const sameValue = (a: unknown, b: unknown) =>
    JSON.stringify(normalise(a)) === JSON.stringify(normalise(b));

const sameTrainerEntry = (a: any, b: any) =>
    TRAINER_FLAG_FIELDS.every(field => sameValue(a?.[field], b?.[field]));

/**
 * Builds the update document for a non-staff trainer.
 *
 * Staff may rewrite the whole document. Everyone else may only toggle the flags on their own
 * trainer entry: any other changed field, or a changed entry belonging to someone else, is
 * rejected instead of being silently dropped. The stored document wins for every other field,
 * so a forged request body cannot touch data the caller does not own.
 */
export const buildOwnedUpdate = (
    stored: any,
    body: any,
    user: { name: string }
): { update: any } | { error: string } => {
    const changedFields = Object.keys(body).filter(
        key => !NON_EDITABLE_FIELDS.has(key) && !sameValue(body[key], stored[key])
    );
    if (changedFields.length > 0) {
        return { error: `You can only change your own collection status (rejected: ${changedFields.join(', ')})` };
    }

    if (!Array.isArray(body.trainer)) {
        return { error: 'trainer is required' };
    }

    const isOwn = (name: unknown) =>
        typeof name === 'string' && name.toLowerCase() === user.name.toLowerCase();

    const ownEntry = body.trainer.find((entry: any) => isOwn(entry?.name));
    if (!ownEntry) {
        return { error: 'You can only change your own collection status' };
    }

    const changesAnotherTrainer = body.trainer.some((entry: any) => {
        if (typeof entry?.name !== 'string' || isOwn(entry.name)) return false;
        const current = (stored.trainer ?? []).find(
            (s: any) => typeof s?.name === 'string' && s.name.toLowerCase() === entry.name.toLowerCase()
        );
        return !sameTrainerEntry(entry, current);
    });
    if (changesAnotherTrainer) {
        return { error: "You cannot change another trainer's collection status" };
    }

    const storedEntry = (stored.trainer ?? []).find((s: any) => isOwn(s?.name));
    const patch: any = {};
    for (const field of TRAINER_FLAG_FIELDS) {
        if (typeof ownEntry[field] === 'boolean') patch[field] = ownEntry[field];
    }
    const mergedEntry = { ...(storedEntry ?? {}), name: storedEntry?.name ?? user.name, ...patch };

    const trainers = (stored.trainer ?? []).map((s: any) => (isOwn(s?.name) ? mergedEntry : s));
    if (!storedEntry) trainers.push(mergedEntry);

    return { update: { trainer: trainers } };
};

export const getAllPokemon = async (req: Request, res: Response) => {
    try {
        const { shiny } = req.query;
        let query: any = {
            mega: { $ne: true },
            gmaxDex: { $ne: true }
        };

        if (shiny === 'true') {
            query.shinyDex = true;
            query.releaseShiny = true;
        }

        if (req.query.lucky === 'true') {
            query.luckyDex = true;
            query.release = true;
        }

        if (req.query.main === 'true') {
            query.mainDex = true;
            query.release = true;
        }

        if (req.query.xxl === 'true') {
            query.xxlDex = true;
            query.release = true;
        }

        if (req.query.xxs === 'true') {
            query.xxsDex = true;
            query.release = true;
        }

        if (req.query.perfect === 'true') {
            query.perfectDex = true;
            query.release = true;
        }

        if (req.query.hundo === 'true') {
            query.release = true;
            query.shadow = { $ne: true };
            query.mega = { $ne: true };
            query.gmaxDex = { $ne: true };
            query.$and = [
                { $or: [{ costume: "" }, { costume: null }] },
                { $or: [{ dmax: { $ne: true } }, { mainDex: { $ne: false } }] }
            ];
        }

        const pokemon = await Pokemon.find(query).sort({ dex: 1 }).select('-__v');
        res.json(pokemon);
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const getGroupedPokemon = async (req: Request, res: Response) => {
    try {
        const { stat } = req.query;
        let matchQuery: any = {
            // dmax: { $ne: true },
            mega: { $ne: true },
            gmaxDex: { $ne: true }
        };

        if (stat === 'shiny') {
            matchQuery.shinyDex = true;
            matchQuery.releaseShiny = true;
        } else if (stat === 'lucky') {
            matchQuery.luckyDex = true;
            matchQuery.release = true;
        } else if (stat === 'xxl') {
            matchQuery.xxlDex = true;
            matchQuery.release = true;
        } else if (stat === 'xxs') {
            matchQuery.xxsDex = true;
            matchQuery.release = true;
        } else if (stat === 'perfect') {
            matchQuery.perfectDex = true;
            matchQuery.release = true;
        } else if (stat === 'shadow') {
            // Shadow lists are driven by shadowDex alone, so a shadow entry counts even if it
            // is not flagged as released yet.
            matchQuery.shadowDex = true;
        } else if (stat === 'purified') {
            // Purified lists are driven by purifiedDex alone, mirroring shadow.
            matchQuery.purifiedDex = true;
        } else if (stat === 'hundo') {
            matchQuery.release = true;
            matchQuery.shadow = { $ne: true };
            matchQuery.mega = { $ne: true };
            matchQuery.gmaxDex = { $ne: true };
            matchQuery.$and = [
                { $or: [{ costume: "" }, { costume: null }] },
                { $or: [{ dmax: { $ne: true } }, { mainDex: { $ne: false } }] }
            ];
        }

        const regions = ['KANTO', 'JOHTO', 'HOENN', 'SINNOH', 'UNOVA', 'KALOS', 'ALOLA', 'GALAR', 'HISUI', 'PALDEA', 'UNIDENTIFIED'];

        const grouped = await Pokemon.aggregate([
            { $match: matchQuery },
            {
                $addFields: {
                    regionOrder: {
                        $indexOfArray: [regions, '$region']
                    }
                }
            },
            // Sort by dex and regionOrder before grouping to ensure consistent representative
            { $sort: { dex: 1, regionOrder: 1, _id: 1 } },
            {
                $group: {
                    _id: '$dex',
                    dex: { $first: '$dex' },
                    name: { $first: '$name' },
                    region: { $first: '$region' },
                    dexGroup: { $first: '$dexGroup' },
                    regionOrder: { $first: '$regionOrder' },
                    representative: { $first: '$$ROOT' },
                    variants: { $push: '$$ROOT' }
                }
            },
            // Final sort by region and then dex
            { $sort: { regionOrder: 1, dex: 1 } }
        ]);

        res.json(grouped);
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const getPokemonById = async (req: Request, res: Response) => {
    try {
        const pokemon = await Pokemon.findById(req.params.id).select('-__v');
        if (!pokemon) return res.status(404).json({ message: 'Pokemon not found' });
        res.json(pokemon);
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const createPokemon = async (req: Request, res: Response) => {
    const pokemon = new Pokemon(req.body);
    try {
        const newPokemon = await pokemon.save();

        // Emit real-time event
        const io = req.app.get('socketio');
        io.emit('pokemonCreated', newPokemon);

        res.status(201).json(newPokemon);
    } catch (error: any) {
        res.status(400).json({ message: error.message });
    }
};

export const updatePokemon = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ message: 'Access Token required' });

        const existing = await Pokemon.findById(req.params.id);
        if (!existing) return res.status(404).json({ message: 'Pokemon not found' });

        let update: any = req.body;
        if (!STAFF_ROLES.includes(user.role)) {
            const result = buildOwnedUpdate(existing.toObject(), req.body, user);
            if ('error' in result) return res.status(403).json({ message: result.error });
            update = result.update;
        }

        const updatedPokemon = await Pokemon.findByIdAndUpdate(req.params.id, update, { returnDocument: 'after' });
        if (!updatedPokemon) return res.status(404).json({ message: 'Pokemon not found' });

        // Emit real-time event
        const io = req.app.get('socketio');
        io.emit('pokemonUpdated', updatedPokemon);

        res.json(updatedPokemon);
    } catch (error: any) {
        res.status(400).json({ message: error.message });
    }
};

export const deletePokemon = async (req: Request, res: Response) => {
    try {
        const pokemon = await Pokemon.findByIdAndDelete(req.params.id);
        if (!pokemon) return res.status(404).json({ message: 'Pokemon not found' });

        // Emit real-time event
        const io = req.app.get('socketio');
        io.emit('pokemonDeleted', req.params.id);

        res.json({ message: 'Pokemon deleted' });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

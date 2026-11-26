import { Request, Response } from 'express';
import Pokemon from '../models/Pokemon';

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

export const updatePokemon = async (req: Request, res: Response) => {
    try {
        const updatedPokemon = await Pokemon.findByIdAndUpdate(req.params.id, req.body, { returnDocument: 'after' });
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

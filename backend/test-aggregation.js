const mongoose = require('mongoose');
const regions = ['KANTO', 'JOHTO', 'HOENN', 'SINNOH', 'UNOVA', 'KALOS', 'ALOLA', 'GALAR', 'HISUI', 'PALDEA', 'UNIDENTIFIED'];

async function test() {
    try {
        const uri = 'mongodb://homelab:Genesis1979@192.168.8.111:27017/pokedex?authSource=admin';
        await mongoose.connect(uri);
        console.log('Connected to MongoDB');

        const stat = 'shiny';
        let matchQuery = {
            shadow: { $ne: true },
            mega: { $ne: true },
            gmaxDex: { $ne: true },
            shinyDex: true,
            releaseShiny: true
        };

        const grouped = await mongoose.connection.collection('pokemons').aggregate([
            { $match: matchQuery },
            {
                $addFields: {
                    regionOrder: {
                        $indexOfArray: [regions, '$region']
                    }
                }
            },
            { $sort: { dex: 1, regionOrder: 1, _id: 1 } },
            {
                $group: {
                    _id: '$dex',
                    dex: { $first: '$dex' },
                    name: { $first: '$name' },
                    region: { $first: '$region' },
                    regionOrder: { $first: '$regionOrder' },
                    representative: { $first: '$$ROOT' },
                    variants: { $push: '$$ROOT' }
                }
            },
            { $sort: { regionOrder: 1, dex: 1 } }
        ]).toArray();

        console.log('Grouped count:', grouped.length);
        if (grouped.length > 0) {
            console.log('First item:', JSON.stringify(grouped[0], null, 2));
        }

        const totalCount = await mongoose.connection.collection('pokemons').countDocuments();
        console.log('Total Pokemon in DB:', totalCount);

        process.exit(0);
    } catch (e) {
        console.error('ERROR:', e);
        process.exit(1);
    }
}

test();

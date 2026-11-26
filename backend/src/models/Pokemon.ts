import mongoose, { Schema, Document } from 'mongoose';

const regions = ['KANTO', 'JOHTO', 'HOENN', 'SINNOH', 'UNOVA', 'KALOS', 'ALOLA', 'GALAR', 'HISUI', 'PALDEA', 'UNIDENTIFIED'] as const;
type Region = (typeof regions)[number];

export interface ITrainer {
    name: string;
    shiny?: boolean;
    perfect?: boolean;
    lucky?: boolean;
    xxl?: boolean;
    xxs?: boolean;
    mega?: boolean;
    dmax?: boolean;
    gmax?: boolean;
    shadow?: boolean;
    purified?: boolean;
    maleHundo?: boolean;
    femaleHundo?: boolean;
    unknownHundo?: boolean;
    costume?: boolean;
}

export interface IPokemon extends Document {
    dex: number;
    dexGroup?: string;
    name: string;
    candy: string;
    region: Region;

    evolution?: number;
    male?: boolean;
    female?: boolean;

    trade?: boolean;
    legendary?: boolean;
    mythical?: boolean;
    ultraBeast?: boolean;
    release?: boolean;
    releaseShiny?: boolean;
    releaseDate?: Date;
    releaseShinyDate?: Date;

    form?: string;
    formName?: string;
    formNumber?: number;

    costume?: string;
    costumeName?: string;
    costumeNumber?: number;

    image?: string;
    imageShiny?: string;

    mainDex?: boolean;
    shinyDex?: boolean;
    perfectDex?: boolean;
    luckyDex?: boolean;
    xxlDex?: boolean;
    xxsDex?: boolean;
    shadowDex?: boolean;
    purifiedDex?: boolean;
    megaDex?: boolean;
    gmaxDex?: boolean;

    shadow?: boolean;
    dmax?: boolean;
    gmax?: boolean;
    mega?: boolean;

    trainer: ITrainer[];
}

const TrainerSchema: Schema = new Schema(
    {
        name: { type: String, required: true, trim: true },
        shiny: { type: Boolean },
        perfect: { type: Boolean },
        lucky: { type: Boolean },
        xxl: { type: Boolean },
        xxs: { type: Boolean },
        mega: { type: Boolean },
        dmax: { type: Boolean },
        gmax: { type: Boolean },
        shadow: { type: Boolean },
        purified: { type: Boolean },
        maleHundo: { type: Boolean },
        femaleHundo: { type: Boolean },
        unknownHundo: { type: Boolean },
        costume: { type: Boolean },
    },
    { _id: false, strict: "throw" }
);

const PokemonSchema: Schema = new Schema({
    dex: { type: Number, required: true },
    dexGroup: { type: String },

    name: { type: String, required: true, uppercase: true },
    candy: { type: String, required: true, uppercase: true },

    region: {
        type: String,
        required: true,
        uppercase: true,
        enum: regions,
    },

    evolution: { type: Number },
    male: { type: Boolean },
    female: { type: Boolean },

    trade: { type: Boolean },
    legendary: { type: Boolean },
    ultraBeast: { type: Boolean },
    release: { type: Boolean },
    releaseShiny: { type: Boolean },
    releaseDate: { type: Date },
    releaseShinyDate: { type: Date },

    form: { type: String },
    formName: { type: String },
    formNumber: { type: Number },

    costume: { type: String },
    costumeName: { type: String },
    costumeNumber: { type: Number },

    image: { type: String },
    imageShiny: { type: String },

    mainDex: { type: Boolean },
    shinyDex: { type: Boolean },
    perfectDex: { type: Boolean },
    luckyDex: { type: Boolean },
    xxlDex: { type: Boolean },
    xxsDex: { type: Boolean },
    shadowDex: { type: Boolean },
    purifiedDex: { type: Boolean },
    megaDex: { type: Boolean },
    gmaxDex: { type: Boolean },

    shadow: { type: Boolean },
    dmax: { type: Boolean },
    mega: { type: Boolean },

    trainer: {
        type: [TrainerSchema],
        default: [],
    },
},
    {
        timestamps: true,
        versionKey: false
    }
);

// Indexes for performance optimization
PokemonSchema.index({ dex: 1 });
PokemonSchema.index({ region: 1 });
PokemonSchema.index({ shinyDex: 1 });
PokemonSchema.index({ luckyDex: 1 });
PokemonSchema.index({ xxlDex: 1 });
PokemonSchema.index({ xxsDex: 1 });
PokemonSchema.index({ perfectDex: 1 });

export default mongoose.model<IPokemon>('Pokemon', PokemonSchema);

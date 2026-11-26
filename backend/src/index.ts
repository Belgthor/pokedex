import dotenv from 'dotenv';
dotenv.config();
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import mongoose from 'mongoose';
import cors from 'cors';
import compression from 'compression';
import pokemonRoutes from './routes/pokemonRoutes';
import trainerRoutes from './routes/trainerRoutes';
import path from 'path';
import fs from 'fs';
import { getJwtSecrets } from './config/secrets';

// Fail fast: signing secrets must be present and real before anything is served. Starting with a
// missing or template value would issue tokens anyone can forge.
try {
    getJwtSecrets();
} catch (error: any) {
    console.error(`[Startup] ${error.message}`);
    process.exit(1);
}

const allowedOrigins = [
    'https://netfamily.ca',
    'https://pokedex.netfamily.ca',
    'https://test.netfamily.ca',
    'http://localhost:4000',
    'http://localhost:4200',
    'http://127.0.0.1:4000',
    'http://127.0.0.1:4200',
    'http://192.168.8.172:4000',
    'http://192.168.8.172:4200'
];

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: allowedOrigins,
        methods: ["GET", "POST"]
    },
});

// HIGH-PRIORITY: Specialized Font-Server Middleware
// Detects and serves font files directly to prevent SPA fallbacks or proxy-level hijacking.
app.use((req, res, next) => {
    if (req.path.match(/\.(woff2?|ttf|otf|eot)$/)) {
        const fileName = path.basename(req.path);

        // Potential font locations
        const potentialFontPaths = [
            path.join(__dirname, 'public/media', fileName),
            path.join(__dirname, '../../frontend/dist/frontend/browser/media', fileName),
            path.join(__dirname, '../frontend/dist/frontend/browser/media', fileName),
            path.join(process.cwd(), 'frontend/dist/frontend/browser/media', fileName),
            path.join(process.cwd(), 'dist/frontend/browser/media', fileName),
            path.join(process.cwd(), 'public/media', fileName)
        ];

        for (const fontFile of potentialFontPaths) {
            if (fs.existsSync(fontFile)) {
                if (fontFile.endsWith('.woff2')) res.setHeader('Content-Type', 'font/woff2');
                else if (fontFile.endsWith('.woff')) res.setHeader('Content-Type', 'font/woff');
                return res.sendFile(fontFile);
            }
        }
    }
    next();
});


app.use(cors({
    origin: (origin, callback) => {
        // Allow requests with no origin (like mobile apps or curl)
        if (!origin) return callback(null, true);
        if (allowedOrigins.indexOf(origin) === -1) {
            console.warn(`[CORS] Request from blocked origin: ${origin}`);
            const msg = 'The CORS policy for this site does not allow access from the specified Origin.';
            return callback(new Error(msg), false);
        }
        return callback(null, true);
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization'],
    exposedHeaders: ['Authorization']
}));
app.use(express.json());
app.use(compression());

// API Routes
app.use('/api/pokemon', pokemonRoutes);
app.use('/api/trainers', trainerRoutes);

// Static frontend files - Try multiple common production paths
const potentialPaths = [
    // Packaged layout: the frontend is bundled next to the compiled server.
    path.join(__dirname, 'public'),
    path.join(process.cwd(), 'public'),
    // Development / monorepo layout.
    path.join(__dirname, '../../frontend/dist/frontend/browser'),
    path.join(__dirname, '../frontend/dist/frontend/browser'),
    path.join(process.cwd(), 'frontend/dist/frontend/browser'),
    path.join(process.cwd(), 'dist/frontend/browser')
];

let frontendPath = potentialPaths[0];
for (const p of potentialPaths) {
    if (fs.existsSync(path.join(p, 'index.html'))) {
        frontendPath = p;
        break;
    }
}

console.log(`[Static] Serving frontend from: ${frontendPath}`);

// Static files (standard assets)
app.use(express.static(frontendPath, {
    maxAge: '1d', // Cache static assets for 1 day
    etag: true
}));

// Fallback for SPA routing
app.get(/^(.*)$/, (req, res) => {
    // Skip API calls
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'API route not found' });
    }

    // Ensure index.html exists before sending
    const indexPath = path.join(frontendPath, 'index.html');
    res.sendFile(indexPath, (err) => {
        if (err) {
            res.status(404).send('Frontend not found. Please ensure the project is built.');
        }
    });
});

// Socket.io connection
io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
    });
});

// Pass io instance to app
app.set('socketio', io);

const PORT = process.env.PORT || 4000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/pokemon_db';

mongoose.connect(MONGODB_URI)
    .then(() => {
        console.log('Connected to MongoDB');
        server.listen(PORT, () => {
            console.log(`[Server] Listening on port ${PORT}`);
        });
    })
    .catch((error) => {
        console.error('MongoDB connection error:', error);
    });

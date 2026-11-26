import express from 'express';
import * as pokemonController from '../controllers/pokemonController';
import { authMiddleware, roleMiddleware } from '../middleware/authMiddleware';

const router = express.Router();

router.get('/', pokemonController.getAllPokemon);
router.get('/grouped', pokemonController.getGroupedPokemon);
router.get('/:id', pokemonController.getPokemonById);

// Protected routes
// Creating a dex entry writes data that belongs to nobody, so it stays a staff action — the same
// rule the client applies in canEdit(). Otherwise any trainer could add records carrying other
// trainers' collection statuses.
router.post('/', authMiddleware, roleMiddleware(['admin', 'moderator']), pokemonController.createPokemon);
router.put('/:id', authMiddleware, pokemonController.updatePokemon);
router.delete('/:id', authMiddleware, roleMiddleware(['admin']), pokemonController.deletePokemon);

export default router;

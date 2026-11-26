import express from 'express';
import * as pokemonController from '../controllers/pokemonController';
import { authMiddleware, roleMiddleware } from '../middleware/authMiddleware';

const router = express.Router();

router.get('/', pokemonController.getAllPokemon);
router.get('/grouped', pokemonController.getGroupedPokemon);
router.get('/:id', pokemonController.getPokemonById);

// Protected routes
router.post('/', authMiddleware, pokemonController.createPokemon);
router.put('/:id', authMiddleware, pokemonController.updatePokemon);
router.delete('/:id', authMiddleware, roleMiddleware(['admin']), pokemonController.deletePokemon);

export default router;

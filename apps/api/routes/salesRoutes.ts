import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { listSales, createSale, salesSummary } from '../controllers/salesController';

const router = Router();

router.get('/summary', authenticate, salesSummary);
router.get('/', authenticate, listSales);
router.post('/', authenticate, createSale);

export default router;
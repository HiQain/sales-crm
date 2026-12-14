import express from 'express';
import { authenticate, authorizeCompanyAccess } from '../middleware/auth.js';
import {
  addCashFlowOption,
  getCashFlowOptions,
  createCashFlow,
  deleteCashFlow,
  getCashFlows,
  updateCashFlow,
} from '../controllers/cashFlowController.js';

const router = express.Router();

// Cash flow is admin-only: employees get 403 even if they call the API directly.
const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: { message: 'Forbidden' } });
  }
  return next();
};

router.use(authenticate, requireAdmin, authorizeCompanyAccess);

router.get('/options', getCashFlowOptions);
router.post('/options', addCashFlowOption);
router.get('/', getCashFlows);
router.post('/', createCashFlow);
router.put('/:id', updateCashFlow);
router.delete('/:id', deleteCashFlow);

export default router;

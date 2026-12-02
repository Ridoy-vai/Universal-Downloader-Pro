import { Router } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth';
import { repo } from '../services/repository';

const router = Router();

router.get('/', async (_req, res) => {
  const [plans, settings] = await Promise.all([repo.getPlans(), repo.getSettings()]);
  res.json({
    plans: plans.filter((p) => p.active),
    paymentGatewayConfigured: settings.paymentGatewayConfigured,
  });
});

router.get('/subscription', requireAuth, async (req: AuthenticatedRequest, res) => {
  const [subscription, plans, settings] = await Promise.all([
    repo.createOrGetSubscription(req.authUser!.id, req.authUser!.planTier),
    repo.getPlans(),
    repo.getSettings(),
  ]);
  const activePlan = plans.find((p) => p.tier === req.authUser!.planTier) || plans[0];

  res.json({
    subscription,
    plan: activePlan,
    paymentGatewayConfigured: settings.paymentGatewayConfigured,
  });
});

router.post('/checkout', requireAuth, async (_req: AuthenticatedRequest, res) => {
  const settings = await repo.getSettings();
  if (!settings.paymentGatewayConfigured) {
    res.status(501).json({
      error:
        'Paid plan checkout is disabled until a live payment gateway (such as Stripe) is configured by the platform administrator.',
      paymentGatewayConfigured: false,
    });
    return;
  }

  res.status(501).json({
    error: 'Connect your payment provider webhook and checkout session keys to activate live billing.',
    paymentGatewayConfigured: false,
  });
});

export default router;

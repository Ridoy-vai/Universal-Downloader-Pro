import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth';
import { repo } from '../services/repository';

const router = Router();

router.get('/active', async (_req: AuthenticatedRequest, res) => {
  const settings = await repo.getSettings();
  res.json({
    adsEnabled: settings.adsEnabled,
    adModeOverride: settings.adModeOverride,
    adsenseAutoAdsEnabled: settings.adsenseAutoAdsEnabled,
    adPlacements: settings.adPlacements,
  });
});

export default router;

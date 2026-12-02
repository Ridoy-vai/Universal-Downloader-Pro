import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth';
import { repo } from '../services/repository';

const router = Router();

router.get('/active', async (req: AuthenticatedRequest, res) => {
  const settings = await repo.getSettings();
  const quota = req.quota;

  if (quota?.adFree) {
    res.json({
      ads: [],
      adsenseClientId: '',
      adFree: true,
    });
    return;
  }

  const allActive = await repo.listAds(true);
  const filtered = allActive.filter((ad) => {
    if (!settings.adPlacements[ad.placement]) return false;
    if (quota?.reducedAds) {
      return ad.placement === 'homepage_banner' || ad.placement === 'footer';
    }
    return true;
  });

  res.json({
    ads: filtered,
    adsenseClientId: settings.adsenseClientId || '',
    adFree: false,
  });
});

router.post('/:id/impression', async (req: AuthenticatedRequest, res) => {
  await repo.recordAdEvent(
    req.params.id,
    'impression',
    req.authUser?.id || null,
    req.visitorId || null
  );
  res.json({ ok: true });
});

router.post('/:id/click', async (req: AuthenticatedRequest, res) => {
  await repo.recordAdEvent(
    req.params.id,
    'click',
    req.authUser?.id || null,
    req.visitorId || null
  );
  res.json({ ok: true });
});

export default router;

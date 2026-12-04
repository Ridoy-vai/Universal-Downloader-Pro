import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AD_SLOT_PLACEMENTS,
  createAdBuildConfiguration,
  createAdRuntimeConfiguration,
  isAutoAdsRouteAllowed,
  publicFooterAdPlacement,
  resolveAdMode,
  shouldLoadAutoAds,
} from './config';

const enabledPlacements = Object.fromEntries(
  AD_SLOT_PLACEMENTS.map((placement) => [placement, true])
) as Record<(typeof AD_SLOT_PLACEMENTS)[number], boolean>;

function runtimeConfiguration(options: {
  mode?: string;
  isDev?: boolean;
  override?: 'environment' | 'disabled' | 'test' | 'adsense';
  adsEnabled?: boolean;
  autoAds?: boolean;
  placementEnabled?: (typeof AD_SLOT_PLACEMENTS)[number];
  adFree?: boolean;
} = {}) {
  const build = createAdBuildConfiguration({
    mode: options.mode,
    isDev: options.isDev ?? true,
    adsenseClientId: 'ca-pub-1234567890123456',
    slots: Object.fromEntries(
      AD_SLOT_PLACEMENTS.map((placement) => [placement, '1234567890'])
    ),
  });
  return createAdRuntimeConfiguration(
    build,
    {
      adsEnabled: options.adsEnabled ?? true,
      adModeOverride: options.override ?? 'environment',
      adsenseAutoAdsEnabled: options.autoAds ?? false,
      adPlacements: {
        ...enabledPlacements,
        ...(options.placementEnabled ? { [options.placementEnabled]: false } : {}),
      },
    },
    {
      settingsLoaded: true,
      adFree: options.adFree ?? false,
      reducedAds: false,
      cookieConsentAllowed: true,
    }
  );
}

test('defaults to test ads in development and disabled in production', () => {
  assert.equal(createAdBuildConfiguration({ isDev: true }).mode, 'test');
  assert.equal(createAdBuildConfiguration({ isDev: false }).mode, 'disabled');
});

test('supports explicit disabled, test, and AdSense build modes', () => {
  assert.equal(createAdBuildConfiguration({ mode: 'disabled', isDev: true }).mode, 'disabled');
  assert.equal(createAdBuildConfiguration({ mode: 'test', isDev: false }).mode, 'test');
  assert.equal(createAdBuildConfiguration({ mode: 'adsense', isDev: false }).mode, 'adsense');
  assert.equal(resolveAdMode('test', 'adsense'), 'test');
  assert.equal(resolveAdMode('adsense', 'environment'), 'adsense');
});

test('invalid build modes fail closed', () => {
  const config = createAdBuildConfiguration({ mode: 'unknown', isDev: true });
  assert.equal(config.mode, 'disabled');
  assert.equal(config.invalidMode, true);
});

test('global, individual placement, ad-free, and reduced-ad settings are enforced', () => {
  assert.equal(runtimeConfiguration({ adsEnabled: false }).enabled, false);
  assert.equal(runtimeConfiguration({ placementEnabled: 'home_middle' }).placementEnabled.home_middle, false);
  assert.equal(runtimeConfiguration({ adFree: true }).enabled, false);

  const reduced = createAdRuntimeConfiguration(
    createAdBuildConfiguration({ mode: 'adsense', isDev: false }),
    {
    adsEnabled: true,
    adModeOverride: 'environment',
    adsenseAutoAdsEnabled: false,
    adPlacements: enabledPlacements,
    },
    { settingsLoaded: true, adFree: false, reducedAds: true, cookieConsentAllowed: true }
  );
  assert.equal(reduced.placementEnabled.home_top, true);
  assert.equal(reduced.placementEnabled.home_bottom, true);
  assert.equal(reduced.placementEnabled.home_sidebar, false);
});

test('Auto Ads only requires a publisher ID and is restricted to informational pages', () => {
  const build = createAdBuildConfiguration({
    mode: 'adsense',
    isDev: false,
    adsenseClientId: 'ca-pub-1234567890123456',
  });
  const autoAds = createAdRuntimeConfiguration(
    build,
    {
      adsEnabled: true,
      adModeOverride: 'environment',
      adsenseAutoAdsEnabled: true,
      adPlacements: enabledPlacements,
    },
    { settingsLoaded: true, adFree: false, reducedAds: false, cookieConsentAllowed: true }
  );

  assert.equal(shouldLoadAutoAds(autoAds, '/privacy'), true);
  assert.equal(shouldLoadAutoAds(autoAds, '/terms/'), true);
  assert.equal(autoAds.slots.privacy_bottom, '');
  assert.equal(isAutoAdsRouteAllowed('/'), false);
  assert.equal(shouldLoadAutoAds(autoAds, '/'), false);
  assert.equal(shouldLoadAutoAds(autoAds, '/login'), false);
  assert.equal(shouldLoadAutoAds(autoAds, '/admin'), false);
});

test('Auto Ads fails closed for test, disabled, missing publisher, consent, or placement off', () => {
  const settings = {
    adsEnabled: true,
    adModeOverride: 'environment' as const,
    adsenseAutoAdsEnabled: true,
    adPlacements: enabledPlacements,
  };
  const options = {
    settingsLoaded: true,
    adFree: false,
    reducedAds: false,
    cookieConsentAllowed: true,
  };
  const adsense = createAdBuildConfiguration({
    mode: 'adsense',
    isDev: false,
    adsenseClientId: 'ca-pub-1234567890123456',
  });
  const testMode = createAdBuildConfiguration({ mode: 'test', isDev: true });
  const missingPublisher = createAdBuildConfiguration({ mode: 'adsense', isDev: false });

  assert.equal(
    shouldLoadAutoAds(createAdRuntimeConfiguration(testMode, settings, options), '/privacy'),
    false
  );
  assert.equal(
    shouldLoadAutoAds(
      createAdRuntimeConfiguration(adsense, { ...settings, adsenseAutoAdsEnabled: false }, options),
      '/privacy'
    ),
    false
  );
  assert.equal(
    shouldLoadAutoAds(
      createAdRuntimeConfiguration(adsense, { ...settings, adsEnabled: false }, options),
      '/privacy'
    ),
    false
  );
  assert.equal(
    shouldLoadAutoAds(createAdRuntimeConfiguration(adsense, settings, { ...options, adFree: true }), '/privacy'),
    false
  );
  assert.equal(
    shouldLoadAutoAds(
      createAdRuntimeConfiguration(adsense, settings, { ...options, cookieConsentAllowed: false }),
      '/privacy'
    ),
    false
  );
  assert.equal(
    shouldLoadAutoAds(
      createAdRuntimeConfiguration(adsense, {
        ...settings,
        adPlacements: { ...enabledPlacements, privacy_bottom: false },
      }, options),
      '/privacy'
    ),
    false
  );
  assert.equal(
    shouldLoadAutoAds(createAdRuntimeConfiguration(missingPublisher, settings, options), '/privacy'),
    false
  );
});

test('public footer placements are limited to home, privacy, and terms pages', () => {
  assert.equal(publicFooterAdPlacement('/'), 'home_bottom');
  assert.equal(publicFooterAdPlacement('/privacy/'), 'privacy_bottom');
  assert.equal(publicFooterAdPlacement('/terms'), 'terms_bottom');

  for (const path of [
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/verify-email',
    '/admin',
    '/dashboard',
    '/history',
    '/settings',
    '/subscription',
    '/contact',
  ]) {
    assert.equal(publicFooterAdPlacement(path), null, `${path} must not receive a footer ad`);
  }
});

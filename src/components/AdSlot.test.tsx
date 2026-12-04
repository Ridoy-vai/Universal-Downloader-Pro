import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdContainer, TestAdPreview } from './AdSlot';
import {
  AD_SLOT_PLACEMENTS,
  createAdBuildConfiguration,
  createAdRuntimeConfiguration,
} from '../lib/ads/config';

const enabledPlacements = Object.fromEntries(
  AD_SLOT_PLACEMENTS.map((placement) => [placement, true])
) as Record<(typeof AD_SLOT_PLACEMENTS)[number], boolean>;

function createConfiguration(options: {
  mode?: string;
  placementEnabled?: (typeof AD_SLOT_PLACEMENTS)[number];
  publisherId?: string;
  missingSlot?: (typeof AD_SLOT_PLACEMENTS)[number];
  cookieConsentAllowed?: boolean;
  autoAds?: boolean;
} = {}) {
  const build = createAdBuildConfiguration({
    mode: options.mode || 'test',
    isDev: true,
    adsenseClientId: options.publisherId ?? 'ca-pub-1234567890123456',
    slots: Object.fromEntries(
      AD_SLOT_PLACEMENTS.map((placement) => [
        placement,
        placement === options.missingSlot ? '' : '1234567890',
      ])
    ),
  });
  return createAdRuntimeConfiguration(
    build,
    {
      adsEnabled: true,
      adModeOverride: 'environment',
      adsenseAutoAdsEnabled: options.autoAds ?? false,
      adPlacements: {
        ...enabledPlacements,
        ...(options.placementEnabled ? { [options.placementEnabled]: false } : {}),
      },
    },
    {
      settingsLoaded: true,
      adFree: false,
      reducedAds: false,
      cookieConsentAllowed: options.cookieConsentAllowed ?? true,
    }
  );
}

test('test mode renders a clearly labeled, distinct, non-clickable test advertisement', () => {
  const markup = renderToStaticMarkup(
    <AdContainer
      placement="home_top"
      configuration={createConfiguration()}
    />
  );

  assert.match(markup, /TEST ADVERTISEMENT/);
  assert.match(markup, /Home top banner/);
  assert.match(markup, /data-ad-dimensions="Responsive banner:/);
  assert.match(markup, /min-h-\[100px\]/);
  assert.doesNotMatch(markup, /adsbygoogle|<a(?:\s|>)|impression|click/i);
});

test('disabled mode and individually disabled placements render nothing', () => {
  assert.equal(
    renderToStaticMarkup(
      <AdContainer
        placement="home_top"
        configuration={createConfiguration({ mode: 'disabled' })}
      />
    ),
    ''
  );
  assert.equal(
    renderToStaticMarkup(
      <AdContainer
        placement="home_middle"
        configuration={createConfiguration({ placementEnabled: 'home_middle' })}
      />
    ),
    ''
  );
});

test('AdSense units render only when publisher, slot, and consent configuration are present', () => {
  const valid = renderToStaticMarkup(
    <AdContainer
      placement="home_sidebar"
      configuration={createConfiguration({ mode: 'adsense' })}
    />
  );
  assert.match(valid, /class="adsbygoogle block w-full"/);
  assert.match(valid, /data-ad-client="ca-pub-1234567890123456"/);
  assert.match(valid, /data-ad-slot="1234567890"/);

  for (const missing of [
    { publisherId: '' },
    { missingSlot: 'home_sidebar' as const },
    { cookieConsentAllowed: false },
  ]) {
    const markup = renderToStaticMarkup(
      <AdContainer
        placement="home_sidebar"
        configuration={createConfiguration({ mode: 'adsense', ...missing })}
      />
    );
    assert.equal(markup, '');
  }
});

test('Auto Ads does not require or render manual slot units', () => {
  const markup = renderToStaticMarkup(
    <AdContainer
      placement="home_top"
      configuration={createConfiguration({ mode: 'adsense', autoAds: true })}
    />
  );
  assert.equal(markup, '');
});

test('the admin preview shows every clearly identified test placement', () => {
  const markup = renderToStaticMarkup(<TestAdPreview />);
  assert.equal((markup.match(/TEST ADVERTISEMENT/g) || []).length, AD_SLOT_PLACEMENTS.length);
  for (const placement of AD_SLOT_PLACEMENTS) {
    assert.match(markup, new RegExp(`data-ad-placement="${placement}"`));
  }
  assert.doesNotMatch(markup, /adsbygoogle|<a(?:\s|>)|impression|click/i);
});

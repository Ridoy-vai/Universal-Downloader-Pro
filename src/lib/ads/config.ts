import type { AdMode, AdModeOverride, AdSlotPlacement } from '../../../shared/types';

export const AD_SLOT_PLACEMENTS = [
  'home_top',
  'home_sidebar',
  'home_middle',
  'home_bottom',
  'privacy_bottom',
  'terms_bottom',
] as const satisfies readonly AdSlotPlacement[];

export const AD_PLACEMENT_DETAILS: Record<
  AdSlotPlacement,
  { label: string; dimensions: string; reservedHeightClass: string; testDescription: string }
> = {
  home_top: {
    label: 'Home top banner',
    dimensions: 'Responsive banner: up to 970x90 desktop / 320x100 mobile',
    reservedHeightClass: 'min-h-[100px]',
    testDescription: 'Responsive display placement above the home page introduction.',
  },
  home_sidebar: {
    label: 'Home sidebar rectangle',
    dimensions: '300x250 rectangle',
    reservedHeightClass: 'min-h-[250px]',
    testDescription: 'Desktop rectangle placement beside informational content.',
  },
  home_middle: {
    label: 'Home middle banner',
    dimensions: 'Responsive banner: up to 728x90',
    reservedHeightClass: 'min-h-[100px]',
    testDescription: 'In-content placement in a dedicated gap between information sections.',
  },
  home_bottom: {
    label: 'Home footer banner',
    dimensions: 'Responsive banner: up to 970x90 desktop / 320x100 mobile',
    reservedHeightClass: 'min-h-[100px]',
    testDescription: 'Responsive display placement below all home page content.',
  },
  privacy_bottom: {
    label: 'Privacy page bottom banner',
    dimensions: 'Responsive banner: up to 728x90',
    reservedHeightClass: 'min-h-[100px]',
    testDescription: 'Responsive display placement after the privacy information.',
  },
  terms_bottom: {
    label: 'Terms page bottom banner',
    dimensions: 'Responsive banner: up to 728x90',
    reservedHeightClass: 'min-h-[100px]',
    testDescription: 'Responsive display placement after the terms information.',
  },
};

export const AD_SLOT_ENV_KEYS: Record<AdSlotPlacement, string> = {
  home_top: 'VITE_AD_SLOT_HOME_TOP',
  home_sidebar: 'VITE_AD_SLOT_HOME_SIDEBAR',
  home_middle: 'VITE_AD_SLOT_HOME_MIDDLE',
  home_bottom: 'VITE_AD_SLOT_HOME_BOTTOM',
  privacy_bottom: 'VITE_AD_SLOT_PRIVACY_BOTTOM',
  terms_bottom: 'VITE_AD_SLOT_TERMS_BOTTOM',
};

export interface AdBuildEnvironment {
  mode?: string;
  isDev: boolean;
  adsenseClientId?: string;
  slots?: Partial<Record<AdSlotPlacement, string>>;
}

export interface AdBuildConfiguration {
  mode: AdMode;
  invalidMode: boolean;
  publisherId: string;
  slots: Record<AdSlotPlacement, string>;
}

export interface AdRuntimeSettings {
  adsEnabled: boolean;
  adModeOverride: AdModeOverride;
  adsenseAutoAdsEnabled: boolean;
  adPlacements: Record<AdSlotPlacement, boolean>;
}

export interface AdRuntimeConfiguration extends AdBuildConfiguration {
  enabled: boolean;
  adsenseAutoAdsEnabled: boolean;
  placementEnabled: Record<AdSlotPlacement, boolean>;
  cookieConsentAllowed: boolean;
}

const EMPTY_SLOTS: Record<AdSlotPlacement, string> = {
  home_top: '',
  home_sidebar: '',
  home_middle: '',
  home_bottom: '',
  privacy_bottom: '',
  terms_bottom: '',
};

export function isAdMode(value: string | undefined): value is AdMode {
  return value === 'disabled' || value === 'test' || value === 'adsense';
}

export function isAdModeOverride(value: string | undefined): value is AdModeOverride {
  return value === 'environment' || isAdMode(value);
}

export function isValidPublisherId(value: string | undefined): value is string {
  return Boolean(value && /^ca-pub-\d+$/.test(value));
}

export function isValidAdSlotId(value: string | undefined): value is string {
  return Boolean(value && /^\d+$/.test(value));
}

export function createAdBuildConfiguration(env: AdBuildEnvironment): AdBuildConfiguration {
  const configuredMode = env.mode?.trim().toLowerCase();
  const invalidMode = Boolean(configuredMode && !isAdMode(configuredMode));
  const mode: AdMode = invalidMode
    ? 'disabled'
    : isAdMode(configuredMode)
      ? configuredMode
      : env.isDev
        ? 'test'
        : 'disabled';
  const slots = { ...EMPTY_SLOTS };

  for (const placement of AD_SLOT_PLACEMENTS) {
    slots[placement] = env.slots?.[placement]?.trim() || '';
  }

  return {
    mode,
    invalidMode,
    publisherId: env.adsenseClientId?.trim() || '',
    slots,
  };
}

export function resolveAdMode(
  buildMode: AdMode,
  override: AdModeOverride
): AdMode {
  if (override === 'environment') return buildMode;
  if (override === 'adsense' && buildMode !== 'adsense') return buildMode;
  return override;
}

export function createAdRuntimeConfiguration(
  build: AdBuildConfiguration,
  settings: AdRuntimeSettings,
  options: { settingsLoaded: boolean; adFree: boolean; reducedAds: boolean; cookieConsentAllowed: boolean }
): AdRuntimeConfiguration {
  const mode = resolveAdMode(build.mode, settings.adModeOverride);
  const enabled = options.settingsLoaded && settings.adsEnabled && !options.adFree;
  const reducedPlacementSet = new Set<AdSlotPlacement>(['home_top', 'home_bottom']);

  return {
    ...build,
    mode,
    enabled,
    adsenseAutoAdsEnabled: settings.adsenseAutoAdsEnabled,
    placementEnabled: Object.fromEntries(
      AD_SLOT_PLACEMENTS.map((placement) => [
        placement,
        enabled &&
          settings.adPlacements[placement] === true &&
          (!options.reducedAds || reducedPlacementSet.has(placement)),
      ])
    ) as Record<AdSlotPlacement, boolean>,
    cookieConsentAllowed: options.cookieConsentAllowed,
  };
}

export function isAutoAdsRouteAllowed(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  return path === '/privacy' || path === '/terms';
}

export function shouldLoadAutoAds(
  configuration: AdRuntimeConfiguration,
  pathname: string
): boolean {
  if (
    !configuration.enabled ||
    configuration.mode !== 'adsense' ||
    !configuration.adsenseAutoAdsEnabled ||
    !configuration.cookieConsentAllowed ||
    !isValidPublisherId(configuration.publisherId)
  ) {
    return false;
  }

  const pagePlacement =
    pathname.replace(/\/+$/, '') === '/terms' ? 'terms_bottom' : 'privacy_bottom';
  return isAutoAdsRouteAllowed(pathname) && configuration.placementEnabled[pagePlacement];
}

export function publicFooterAdPlacement(pathname: string): AdSlotPlacement | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return 'home_bottom';
  if (path === '/privacy') return 'privacy_bottom';
  if (path === '/terms') return 'terms_bottom';
  return null;
}

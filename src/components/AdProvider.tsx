import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { adSenseRuntime, type AdSenseScriptStatus } from '../lib/ads/adsense';
import {
  createAdBuildConfiguration,
  createAdRuntimeConfiguration,
  shouldLoadAutoAds,
  type AdRuntimeConfiguration,
} from '../lib/ads/config';

const buildConfiguration = createAdBuildConfiguration({
  mode: import.meta.env?.VITE_AD_MODE,
  isDev: import.meta.env?.DEV ?? false,
  adsenseClientId: import.meta.env?.VITE_ADSENSE_CLIENT_ID,
  slots: {
    home_top: import.meta.env?.VITE_AD_SLOT_HOME_TOP,
    home_sidebar: import.meta.env?.VITE_AD_SLOT_HOME_SIDEBAR,
    home_middle: import.meta.env?.VITE_AD_SLOT_HOME_MIDDLE,
    home_bottom: import.meta.env?.VITE_AD_SLOT_HOME_BOTTOM,
    privacy_bottom: import.meta.env?.VITE_AD_SLOT_PRIVACY_BOTTOM,
    terms_bottom: import.meta.env?.VITE_AD_SLOT_TERMS_BOTTOM,
  },
});

const AdConfigurationContext = createContext<AdRuntimeConfiguration | null>(null);
const AdSenseScriptStatusContext =
  createContext<AdSenseScriptStatus>('not-requested');

export function AdProvider({ children }: { children: React.ReactNode }) {
  const {
    adSettings,
    adSettingsLoaded,
    quota,
    cookieConsentAccepted,
    cookieConsentRequired,
  } = useApp();
  const [scriptStatus, setScriptStatus] = useState<AdSenseScriptStatus>(() =>
    typeof document === 'undefined'
      ? 'not-requested'
      : adSenseRuntime.getScriptStatus(document, buildConfiguration.publisherId)
  );

  const configuration = useMemo(
    () =>
      createAdRuntimeConfiguration(buildConfiguration, adSettings, {
        settingsLoaded: adSettingsLoaded,
        adFree: Boolean(quota?.adFree),
        reducedAds: Boolean(quota?.reducedAds),
        cookieConsentAllowed: !cookieConsentRequired || cookieConsentAccepted,
      }),
    [
      adSettings,
      adSettingsLoaded,
      cookieConsentAccepted,
      cookieConsentRequired,
      quota?.adFree,
      quota?.reducedAds,
    ]
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const publisherId = buildConfiguration.publisherId;
    setScriptStatus(adSenseRuntime.getScriptStatus(document, publisherId));
    return adSenseRuntime.subscribeToScriptStatus((doc, eventPublisherId, status) => {
      if (doc === document && eventPublisherId === publisherId) {
        setScriptStatus(status);
      }
    });
  }, []);

  return (
    <AdSenseScriptStatusContext.Provider value={scriptStatus}>
      <AdConfigurationContext.Provider value={configuration}>
        {children}
      </AdConfigurationContext.Provider>
    </AdSenseScriptStatusContext.Provider>
  );
}

export function useAdConfiguration() {
  const configuration = useContext(AdConfigurationContext);
  if (!configuration) {
    throw new Error('useAdConfiguration must be used inside AdProvider');
  }
  return configuration;
}

export function useAdSenseScriptStatus() {
  return useContext(AdSenseScriptStatusContext);
}

export function AutoAdsLoader() {
  const configuration = useAdConfiguration();
  const location = useLocation();

  useEffect(() => {
    if (!shouldLoadAutoAds(configuration, location.pathname)) return;

    void adSenseRuntime
      .loadScript(document, configuration.publisherId)
      .catch((error: unknown) => {
        console.error('AdSense Auto Ads script failed to load.', error);
      });
  }, [configuration, location.pathname]);

  return null;
}

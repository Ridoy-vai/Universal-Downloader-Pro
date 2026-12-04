import { useEffect, useRef } from 'react';
import type { AdSlotPlacement } from '../../shared/types';
import { useAdConfiguration } from './AdProvider';
import { adSenseRuntime } from '../lib/ads/adsense';
import {
  AD_SLOT_PLACEMENTS,
  AD_PLACEMENT_DETAILS,
  isValidAdSlotId,
  isValidPublisherId,
  type AdRuntimeConfiguration,
} from '../lib/ads/config';

interface AdSlotProps {
  placement: AdSlotPlacement;
  className?: string;
}

interface AdContainerProps extends AdSlotProps {
  configuration: AdRuntimeConfiguration;
}

function TestAdPlaceholder({
  placement,
  className = '',
}: AdSlotProps) {
  const details = AD_PLACEMENT_DETAILS[placement];
  const sizeClass = placement === 'home_sidebar'
    ? 'w-full max-w-[300px] mx-auto'
    : 'w-full max-w-4xl mx-auto';

  return (
    <aside
      aria-label={`Test advertisement: ${details.label}`}
      data-ad-placement={placement}
      data-ad-dimensions={details.dimensions}
      className={`box-border ${sizeClass} ${details.reservedHeightClass} rounded-xl border-2 border-dashed border-indigo-300 dark:border-indigo-700 bg-indigo-50/70 dark:bg-indigo-950/30 p-4 sm:p-5 flex flex-col items-center justify-center text-center ${className}`}
    >
      <span className="rounded-full bg-indigo-100 dark:bg-indigo-900/70 px-2.5 py-1 text-[10px] font-bold tracking-wider text-indigo-800 dark:text-indigo-200">
        TEST ADVERTISEMENT
      </span>
      <h2 className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
        {details.label} - preview only
      </h2>
      <p className="mt-1 max-w-xl text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        {details.testDescription}
      </p>
      <p className="mt-2 text-[10px] font-mono text-slate-500 dark:text-slate-400">
        Intended size: {details.dimensions}
      </p>
    </aside>
  );
}

function AdSenseUnit({
  placement,
  className,
  configuration,
}: AdContainerProps) {
  const elementRef = useRef<HTMLModElement | null>(null);
  const slotId = configuration.slots[placement];

  useEffect(() => {
    const element = elementRef.current;
    if (!element || !configuration.cookieConsentAllowed) return;

    let active = true;
    void adSenseRuntime
      .initializeSlot(
        document,
        window,
        element,
        configuration.publisherId,
        slotId,
        () => active && element.isConnected
      )
      .catch((error: unknown) => {
        console.error('AdSense unit initialization failed.', error);
      });

    return () => {
      active = false;
    };
  }, [
    configuration.cookieConsentAllowed,
    configuration.publisherId,
    slotId,
  ]);

  const details = AD_PLACEMENT_DETAILS[placement];
  const sizeClass = placement === 'home_sidebar'
    ? 'w-full max-w-[300px] mx-auto'
    : 'w-full max-w-4xl mx-auto';

  return (
    <aside
      aria-label="Advertisement"
      data-ad-placement={placement}
      className={`box-border ${sizeClass} ${details.reservedHeightClass} rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-[#121826]/70 p-3 ${className}`}
    >
      <p className="mb-2 text-center text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
        Advertisement
      </p>
      <ins
        ref={elementRef}
        className="adsbygoogle block w-full"
        style={{ display: 'block' }}
        data-ad-client={configuration.publisherId}
        data-ad-slot={slotId}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </aside>
  );
}

export function AdContainer({
  placement,
  className = '',
  configuration,
}: AdContainerProps) {
  if (!configuration.enabled || !configuration.placementEnabled[placement]) return null;

  if (configuration.mode === 'disabled') return null;
  if (configuration.mode === 'test') {
    return <TestAdPlaceholder placement={placement} className={className} />;
  }
  if (configuration.adsenseAutoAdsEnabled) return null;

  if (
    configuration.mode !== 'adsense' ||
    !configuration.cookieConsentAllowed ||
    !isValidPublisherId(configuration.publisherId) ||
    !isValidAdSlotId(configuration.slots[placement])
  ) {
    return null;
  }

  return (
    <AdSenseUnit
      placement={placement}
      className={className}
      configuration={configuration}
    />
  );
}

export function AdSlot({ placement, className = '' }: AdSlotProps) {
  const configuration = useAdConfiguration();
  return (
    <AdContainer
      placement={placement}
      className={className}
      configuration={configuration}
    />
  );
}

export function TestAdPreview() {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {AD_SLOT_PLACEMENTS.map((placement) => (
        <TestAdPlaceholder
          key={placement}
          placement={placement}
        />
      ))}
    </div>
  );
}

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

export type AdsByGoogleWindow = Pick<Window, 'adsbygoogle'>;
export type AdSenseScriptStatus = 'not-requested' | 'loading' | 'loaded' | 'error';

type AdSenseScriptStatusListener = (
  doc: Document,
  publisherId: string,
  status: AdSenseScriptStatus
) => void;

export class AdSenseRuntime {
  private readonly scriptLoads = new WeakMap<Document, Map<string, Promise<void>>>();
  private readonly scriptStatuses = new WeakMap<Document, Map<string, AdSenseScriptStatus>>();
  private readonly initializedSlots = new WeakMap<Element, Set<string>>();
  private readonly statusListeners = new Set<AdSenseScriptStatusListener>();

  getScriptStatus(doc: Document, publisherId: string): AdSenseScriptStatus {
    return this.scriptStatuses.get(doc)?.get(publisherId) || 'not-requested';
  }

  subscribeToScriptStatus(listener: AdSenseScriptStatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  loadScript(doc: Document, publisherId: string): Promise<void> {
    if (!/^ca-pub-\d+$/.test(publisherId)) {
      return Promise.reject(new Error('A valid AdSense publisher ID is required.'));
    }

    let documentLoads = this.scriptLoads.get(doc);
    if (!documentLoads) {
      documentLoads = new Map<string, Promise<void>>();
      this.scriptLoads.set(doc, documentLoads);
    }

    const existingLoad = documentLoads.get(publisherId);
    if (existingLoad) return existingLoad;

    const scriptId = 'google-adsense-script';
    const existingScript = doc.getElementById(scriptId) as HTMLScriptElement | null;
    if (existingScript) {
      if (existingScript.dataset.publisherId !== publisherId) {
        this.setScriptStatus(doc, publisherId, 'error');
        return Promise.reject(new Error('An AdSense script for a different publisher is already present.'));
      }
      if (existingScript.dataset.loaded === 'true') {
        this.setScriptStatus(doc, publisherId, 'loaded');
        const loaded = Promise.resolve();
        documentLoads.set(publisherId, loaded);
        return loaded;
      }
    }

    const script = existingScript || doc.createElement('script');
    if (!existingScript) {
      script.id = scriptId;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.dataset.publisherId = publisherId;
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(publisherId)}`;
    }

    this.setScriptStatus(doc, publisherId, 'loading');
    const promise = new Promise<void>((resolve, reject) => {
      script.addEventListener(
        'load',
        () => {
          script.dataset.loaded = 'true';
          this.setScriptStatus(doc, publisherId, 'loaded');
          resolve();
        },
        { once: true }
      );
      script.addEventListener(
        'error',
        () => {
          documentLoads?.delete(publisherId);
          this.setScriptStatus(doc, publisherId, 'error');
          if (!existingScript) script.remove();
          reject(new Error('The AdSense library could not be loaded.'));
        },
        { once: true }
      );
      if (!existingScript) doc.head.appendChild(script);
    });

    documentLoads.set(publisherId, promise);
    return promise;
  }

  private setScriptStatus(
    doc: Document,
    publisherId: string,
    status: AdSenseScriptStatus
  ): void {
    let documentStatuses = this.scriptStatuses.get(doc);
    if (!documentStatuses) {
      documentStatuses = new Map<string, AdSenseScriptStatus>();
      this.scriptStatuses.set(doc, documentStatuses);
    }
    documentStatuses.set(publisherId, status);
    for (const listener of this.statusListeners) {
      listener(doc, publisherId, status);
    }
  }

  async initializeSlot(
    doc: Document,
    win: AdsByGoogleWindow,
    element: Element,
    publisherId: string,
    slotId: string,
    isCurrent: () => boolean = () => true
  ): Promise<boolean> {
    if (!/^ca-pub-\d+$/.test(publisherId) || !/^\d+$/.test(slotId)) {
      throw new Error('Valid AdSense publisher and slot IDs are required.');
    }

    await this.loadScript(doc, publisherId);
    if (!isCurrent()) return false;
    let initialized = this.initializedSlots.get(element);
    if (!initialized) {
      initialized = new Set<string>();
      this.initializedSlots.set(element, initialized);
    }

    const key = `${publisherId}:${slotId}`;
    if (initialized.has(key)) return false;

    initialized.add(key);
    try {
      const queue = win.adsbygoogle || [];
      win.adsbygoogle = queue;
      queue.push({});
      return true;
    } catch (error) {
      initialized.delete(key);
      throw error;
    }
  }
}

export const adSenseRuntime = new AdSenseRuntime();

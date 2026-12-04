import assert from 'node:assert/strict';
import test from 'node:test';
import { AdSenseRuntime, type AdsByGoogleWindow } from './adsense';

class FakeScript {
  id = '';
  src = '';
  async = false;
  crossOrigin: string | null = null;
  dataset: Record<string, string> = {};
  removed = false;
  private readonly listeners = new Map<string, Array<() => void>>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const callback =
      typeof listener === 'function'
        ? () => listener(new Event(type))
        : () => listener.handleEvent(new Event(type));
    this.listeners.set(type, [...(this.listeners.get(type) || []), callback]);
  }

  remove(): void {
    this.removed = true;
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) || []) listener();
  }
}

class FakeDocument {
  readonly scripts: FakeScript[] = [];
  readonly head = {
    appendChild: (node: Node) => {
      this.scripts.push(node as unknown as FakeScript);
      return node;
    },
  };

  createElement(): HTMLElement {
    return new FakeScript() as unknown as HTMLElement;
  }

  getElementById(id: string): HTMLElement | null {
    return (this.scripts.find((script) => script.id === id) as unknown as HTMLElement) || null;
  }
}

test('AdSense script insertion is deduplicated for a publisher', async () => {
  const runtime = new AdSenseRuntime();
  const fakeDocument = new FakeDocument();
  const doc = fakeDocument as unknown as Document;

  const first = runtime.loadScript(doc, 'ca-pub-1234567890123456');
  const second = runtime.loadScript(doc, 'ca-pub-1234567890123456');
  assert.equal(fakeDocument.scripts.length, 1);
  assert.equal(runtime.getScriptStatus(doc, 'ca-pub-1234567890123456'), 'loading');
  assert.equal(fakeDocument.scripts[0].src.startsWith(
    'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client='
  ), true);
  assert.equal(
    new URL(fakeDocument.scripts[0].src).searchParams.get('client'),
    'ca-pub-1234567890123456'
  );
  assert.equal(new URL(fakeDocument.scripts[0].src).searchParams.size, 1);
  assert.equal(fakeDocument.scripts[0].async, true);

  fakeDocument.scripts[0].dispatch('load');
  await Promise.all([first, second]);
  assert.equal(runtime.getScriptStatus(doc, 'ca-pub-1234567890123456'), 'loaded');
});

test('script load status reports failures to the admin state observer', async () => {
  const runtime = new AdSenseRuntime();
  const fakeDocument = new FakeDocument();
  const doc = fakeDocument as unknown as Document;
  const states: string[] = [];
  const unsubscribe = runtime.subscribeToScriptStatus((eventDocument, publisherId, status) => {
    if (eventDocument === doc && publisherId === 'ca-pub-1234567890123456') {
      states.push(status);
    }
  });

  const load = runtime.loadScript(doc, 'ca-pub-1234567890123456');
  fakeDocument.scripts[0].dispatch('error');
  await assert.rejects(load, /could not be loaded/);

  assert.deepEqual(states, ['loading', 'error']);
  assert.equal(runtime.getScriptStatus(doc, 'ca-pub-1234567890123456'), 'error');
  unsubscribe();
});

test('missing publisher IDs do not insert an AdSense script', async () => {
  const runtime = new AdSenseRuntime();
  const fakeDocument = new FakeDocument();

  await assert.rejects(
    runtime.loadScript(fakeDocument as unknown as Document, ''),
    /publisher ID is required/
  );
  assert.equal(fakeDocument.scripts.length, 0);
});

test('an AdSense slot is initialized at most once per element', async () => {
  const runtime = new AdSenseRuntime();
  const fakeDocument = new FakeDocument();
  const doc = fakeDocument as unknown as Document;
  const element = {} as Element;
  const win: AdsByGoogleWindow = {};
  const publisherId = 'ca-pub-1234567890123456';

  const first = runtime.initializeSlot(doc, win, element, publisherId, '1234567890');
  const second = runtime.initializeSlot(doc, win, element, publisherId, '1234567890');
  assert.equal(fakeDocument.scripts.length, 1);
  fakeDocument.scripts[0].dispatch('load');

  assert.deepEqual(await Promise.all([first, second]), [true, false]);
  assert.equal(win.adsbygoogle?.length, 1);
});

test('invalid publisher or slot IDs are rejected before loading scripts', async () => {
  const runtime = new AdSenseRuntime();
  const fakeDocument = new FakeDocument();
  await assert.rejects(
    runtime.initializeSlot(
      fakeDocument as unknown as Document,
      {},
      {} as Element,
      '',
      'not-a-slot'
    ),
    /Valid AdSense publisher and slot IDs/
  );
  assert.equal(fakeDocument.scripts.length, 0);
});

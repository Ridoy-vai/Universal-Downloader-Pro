import React, { useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { PublicLayout } from '../components/LayoutShell';
import { apiRequest } from '../lib/api';

export function PrivacyPage() {
  return (
    <PublicLayout>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Privacy Policy</h1>
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          Universal Downloader Pro processes only the minimum data needed to enforce fair-use
          quotas, maintain authenticated user accounts, and deliver requested media files.
        </p>
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            1. Anonymous Visitor Cookies
          </h2>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Unregistered visitors receive a cryptographically signed, HTTP-only cookie to track the
            3 complimentary guest downloads without relying on invasive browser fingerprinting or
            identifying you solely by IP address.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            2. Temporary Media Cleanup
          </h2>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Extracted temporary files are isolated per job and automatically purged from server
            storage after 30 minutes.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            3. Advertising & Consent
          </h2>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Local test advertisements are clearly labeled previews and do not record views or clicks.
            If production AdSense is enabled, Google may process data according to its policies and
            the site's consent settings. Eligible ad-free subscribers do not see advertisements.
          </p>
        </section>
      </div>
    </PublicLayout>
  );
}

export function TermsPage() {
  return (
    <PublicLayout>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Terms of Service</h1>
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          By using Universal Downloader Pro, you agree to extract only publicly accessible media
          that you have the legal right or license to save for personal or authorized archival use.
        </p>
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            1. No DRM or Access Bypass
          </h2>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Universal Downloader Pro strictly prohibits bypassing DRM, paywalls, private account
            gates, or technical access controls.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            2. Fair Use & Rate Limits
          </h2>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Automated abuse, credential stuffing, or attempts to circumvent anonymous or account
            quotas may result in immediate suspension.
          </p>
        </section>
      </div>
    </PublicLayout>
  );
}

export function ContactPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/contact', {
        method: 'POST',
        body: JSON.stringify({ name, email, subject, message }),
      });
      setSentMessage(res.message);
      setName('');
      setEmail('');
      setSubject('');
      setMessage('');
    } catch (err) {
      setError((err as Error).message || 'Unable to submit message.');
    } finally {
      setSending(false);
    }
  }

  return (
    <PublicLayout>
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-12">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-6 sm:p-8">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Contact Us</h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Questions about plans, advertising placements, or copyright takedowns? Send us a note.
          </p>

          {sentMessage ? (
            <div className="mt-6 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 flex items-start gap-2.5 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{sentMessage}</span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {error && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}
              <div>
                <label htmlFor="contact-name" className="block text-xs font-medium mb-1">
                  Name
                </label>
                <input
                  id="contact-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
              <div>
                <label htmlFor="contact-email" className="block text-xs font-medium mb-1">
                  Email
                </label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
              <div>
                <label htmlFor="contact-subject" className="block text-xs font-medium mb-1">
                  Subject
                </label>
                <input
                  id="contact-subject"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
              <div>
                <label htmlFor="contact-message" className="block text-xs font-medium mb-1">
                  Message
                </label>
                <textarea
                  id="contact-message"
                  rows={4}
                  required
                  minLength={10}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
              <button
                type="submit"
                disabled={sending}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60"
              >
                {sending && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{sending ? 'Sending...' : 'Send Message'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </PublicLayout>
  );
}

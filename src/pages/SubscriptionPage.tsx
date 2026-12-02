import { useEffect, useState } from 'react';
import { Check, CreditCard, Info } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DashboardLayout } from '../components/LayoutShell';
import { useApp } from '../context/AppContext';
import { apiRequest } from '../lib/api';
import type { PlanDTO } from '../../shared/types';

export function SubscriptionPage() {
  const { user, pushToast } = useApp();
  const [plans, setPlans] = useState<PlanDTO[]>([]);
  const [paymentGatewayConfigured, setPaymentGatewayConfigured] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ plans: PlanDTO[]; paymentGatewayConfigured: boolean }>('/api/plans')
      .then((res) => {
        setPlans(res.plans || []);
        setPaymentGatewayConfigured(Boolean(res.paymentGatewayConfigured));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  async function handleSelectPlan(tier: string) {
    if (!user) {
      pushToast({ type: 'info', title: 'Sign in required', message: 'Please sign in first.' });
      return;
    }
    try {
      await apiRequest('/api/plans/checkout', {
        method: 'POST',
        body: JSON.stringify({ tier }),
      });
    } catch (err) {
      pushToast({
        type: 'info',
        title: 'Billing gateway not yet connected',
        message: (err as Error).message,
      });
    }
  }

  return (
    <DashboardLayout title="Subscription & Plans" breadcrumb="Workspace / Subscription">
      <div className="space-y-6">
        {!paymentGatewayConfigured && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-800 dark:text-amber-300">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Payment gateway ready (standby mode)</p>
              <p className="mt-0.5">
                Subscription tiers, quotas, and ad rules are enforced across the backend. Live
                paid checkout remains disabled until a payment provider (e.g., Stripe) is wired
                to <code className="font-mono">/api/plans/checkout</code>.
              </p>
            </div>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-72 rounded-xl bg-slate-200 dark:bg-slate-800/60 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {plans.map((plan) => {
              const isCurrent = user?.planTier === plan.tier;
              return (
                <div
                  key={plan.id}
                  className={`rounded-xl border p-6 flex flex-col justify-between bg-white dark:bg-[#121826] ${
                    isCurrent
                      ? 'border-indigo-500'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                        {plan.name}
                      </h2>
                      <span className="text-2xl font-bold font-mono text-slate-900 dark:text-white">
                        ${plan.monthlyPriceUsd}
                        <span className="text-xs font-normal text-slate-500">/mo</span>
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                      {plan.tagline}
                    </p>

                    <dl className="mt-4 py-3 border-y border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                      <div className="flex justify-between">
                        <dt className="text-slate-500">Daily Limit</dt>
                        <dd className="font-mono font-semibold">{plan.dailyDownloadLimit}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-slate-500">Max Resolution</dt>
                        <dd className="font-mono font-semibold uppercase">{plan.maxQuality}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-slate-500">Concurrent Jobs</dt>
                        <dd className="font-mono font-semibold">{plan.maxConcurrentDownloads}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-slate-500">Ad Experience</dt>
                        <dd className="font-medium">
                          {plan.adFree ? 'Ad-Free' : plan.reducedAds ? 'Reduced Ads' : 'Standard Ads'}
                        </dd>
                      </div>
                    </dl>

                    <ul className="mt-4 space-y-2 text-xs text-slate-700 dark:text-slate-300">
                      {plan.features.map((f) => (
                        <li key={f} className="flex items-start gap-2">
                          <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {isCurrent ? (
                    <div className="mt-6 py-2.5 text-center text-xs font-semibold rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                      Current Plan
                    </div>
                  ) : !user ? (
                    <Link
                      to="/register"
                      className="mt-6 block text-center py-2.5 px-4 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
                    >
                      Register for Free Plan
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSelectPlan(plan.tier)}
                      className="mt-6 inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>
                        {paymentGatewayConfigured ? `Upgrade to ${plan.name}` : 'Checkout Unavailable (Standby)'}
                      </span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

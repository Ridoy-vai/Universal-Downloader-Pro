import { useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { getPasswordPolicyErrors } from '../../shared/passwordPolicy';

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [visible, setVisible] = useState(false);
  const { className = '', ...inputProps } = props;

  return (
    <div className="relative">
      <input
        {...inputProps}
        type={visible ? 'text' : 'password'}
        className={`${className} pr-10`}
      />
      <button
        type="button"
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
        className="absolute inset-y-0 right-2 inline-flex items-center justify-center px-1 text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

export function PasswordPolicyFeedback({ password }: { password: string }) {
  if (!password) return null;
  const errors = getPasswordPolicyErrors(password);

  return errors.length > 0 ? (
    <ul role="alert" className="mt-1 space-y-0.5 text-[11px] text-rose-600 dark:text-rose-400">
      {errors.map((error) => <li key={error}>{error}</li>)}
    </ul>
  ) : (
    <p role="status" className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400">
      Password meets the requirements.
    </p>
  );
}

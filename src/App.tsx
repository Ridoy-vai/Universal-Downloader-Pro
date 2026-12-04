import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthGateModal } from './components/AuthGateModal';
import { AdProvider, AutoAdsLoader } from './components/AdProvider';
import { ToastContainer } from './components/ToastContainer';
import { AppProvider } from './context/AppContext';
import { AdminPage } from './pages/AdminPage';
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from './pages/AuthPages';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';
import { HomePage } from './pages/HomePage';
import { ContactPage, PrivacyPage, TermsPage } from './pages/LegalPages';
import { SettingsPage } from './pages/SettingsPage';
import { SubscriptionPage } from './pages/SubscriptionPage';

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <AdProvider>
          <AutoAdsLoader />
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/subscription" element={<SubscriptionPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <AuthGateModal />
          <ToastContainer />
        </AdProvider>
      </BrowserRouter>
    </AppProvider>
  );
}

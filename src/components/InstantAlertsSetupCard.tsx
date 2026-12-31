import React, { useEffect, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  MessageCircle,
  Save,
  Send,
  AlertCircle,
} from 'lucide-react';
import { StoreSettings } from '../types';
import {
  checkTelegramServerStatus,
  DEFAULT_EMAILJS_PUBLIC_KEY,
  DEFAULT_EMAILJS_SERVICE_ID,
  DEFAULT_EMAILJS_TEMPLATE_ID,
  DEFAULT_OWNER_EMAIL,
  DEFAULT_OWNER_PHONE_91,
  DEFAULT_TELEGRAM_CHAT_ID,
  getOwnerEmail,
  getOwnerPhone91,
  getOwnerTelegramChatId,
  sendTestEmailAlert,
  sendTestTelegramAlert,
} from '../utils/ownerNotifications';

interface InstantAlertsSetupCardProps {
  storeSettings: StoreSettings;
  onUpdateStoreSettings: (settings: StoreSettings) => void;
}

interface TestResultBanner {
  channel: 'email' | 'telegram' | 'save';
  ok: boolean;
  message: string;
}

export const InstantAlertsSetupCard: React.FC<InstantAlertsSetupCardProps> = ({
  storeSettings,
  onUpdateStoreSettings,
}) => {
  const [emailjsServiceId, setEmailjsServiceId] = useState(
    storeSettings.emailjsServiceId?.trim() || DEFAULT_EMAILJS_SERVICE_ID
  );
  const [emailjsTemplateId, setEmailjsTemplateId] = useState(
    storeSettings.emailjsTemplateId?.trim() || DEFAULT_EMAILJS_TEMPLATE_ID
  );
  const [emailjsPublicKey, setEmailjsPublicKey] = useState(
    storeSettings.emailjsPublicKey?.trim() || DEFAULT_EMAILJS_PUBLIC_KEY
  );
  const [showPublicKey, setShowPublicKey] = useState(false);

  const [testingEmail, setTestingEmail] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [serverTelegramReady, setServerTelegramReady] = useState(false);
  const [statusBanner, setStatusBanner] = useState<TestResultBanner | null>(
    null
  );

  useEffect(() => {
    let active = true;
    void checkTelegramServerStatus().then((status) => {
      if (active) setServerTelegramReady(status.configured);
    });
    return () => {
      active = false;
    };
  }, []);

  // Sync if storeSettings updates from another tab or cloud sync
  useEffect(() => {
    setEmailjsServiceId(
      storeSettings.emailjsServiceId?.trim() || DEFAULT_EMAILJS_SERVICE_ID
    );
    setEmailjsTemplateId(
      storeSettings.emailjsTemplateId?.trim() || DEFAULT_EMAILJS_TEMPLATE_ID
    );
    setEmailjsPublicKey(
      storeSettings.emailjsPublicKey?.trim() || DEFAULT_EMAILJS_PUBLIC_KEY
    );
  }, [
    storeSettings.emailjsServiceId,
    storeSettings.emailjsTemplateId,
    storeSettings.emailjsPublicKey,
  ]);

  const ownerEmail = getOwnerEmail(storeSettings) || DEFAULT_OWNER_EMAIL;
  const ownerWhatsapp = getOwnerPhone91(storeSettings) || DEFAULT_OWNER_PHONE_91;
  const telegramChatId =
    getOwnerTelegramChatId(storeSettings) || DEFAULT_TELEGRAM_CHAT_ID;

  const buildMergedSettings = (): StoreSettings => ({
    ...storeSettings,
    ownerEmail,
    whatsappNumber: ownerWhatsapp,
    telegramChatId,
    emailjsServiceId: emailjsServiceId.trim() || DEFAULT_EMAILJS_SERVICE_ID,
    emailjsTemplateId: emailjsTemplateId.trim() || DEFAULT_EMAILJS_TEMPLATE_ID,
    emailjsPublicKey: emailjsPublicKey.trim() || DEFAULT_EMAILJS_PUBLIC_KEY,
    telegramBotToken: '',
  });

  const handleSaveSettings = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const merged = buildMergedSettings();
    onUpdateStoreSettings(merged);
    setStatusBanner({
      channel: 'save',
      ok: true,
      message:
        'Settings saved! Automatic background Email & Telegram alerts are active for every customer chat, order, cancellation, refund & replacement.',
    });
  };

  const handleSendTestEmail = async () => {
    const merged = buildMergedSettings();
    onUpdateStoreSettings(merged);
    setTestingEmail(true);
    setStatusBanner(null);
    try {
      const result = await sendTestEmailAlert(merged);
      setStatusBanner({
        channel: 'email',
        ok: result.ok,
        message: result.message,
      });
    } finally {
      setTestingEmail(false);
    }
  };

  const handleSendTestTelegram = async () => {
    const merged = buildMergedSettings();
    onUpdateStoreSettings(merged);
    setTestingTelegram(true);
    setStatusBanner(null);
    try {
      const result = await sendTestTelegramAlert(merged);
      setStatusBanner({
        channel: 'telegram',
        ok: result.ok,
        message: result.message,
      });
    } finally {
      setTestingTelegram(false);
    }
  };

  const emailConfigured = Boolean(
    emailjsServiceId.trim() &&
      emailjsTemplateId.trim() &&
      emailjsPublicKey.trim()
  );
  const telegramConfigured = Boolean(serverTelegramReady);

  return (
    <section
      aria-label="Instant Email and Telegram Alerts Setup"
      className="rounded-2xl border-2 border-[#D81B60]/25 bg-white shadow-sm overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-[#231713] via-[#3A1B27] to-[#880E4F] text-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
            <BellRing className="w-5 h-5 text-[#FFE500]" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display font-extrabold text-sm sm:text-base leading-tight">
              Instant Email &amp; Telegram Alerts Setup
            </h3>
            <p className="text-[11px] text-pink-100/90 mt-0.5">
              Auto-alerts on every Customer Chat, New Order, Cancellation,
              Refund &amp; Replacement
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-bold">
          <span
            className={`px-2 py-0.5 rounded-md border ${
              emailConfigured
                ? 'bg-emerald-500/20 border-emerald-300/40 text-emerald-100'
                : 'bg-white/10 border-white/20 text-pink-100'
            }`}
          >
            EmailJS: {emailConfigured ? 'Ready' : 'Setup Needed'}
          </span>
          <span
            className={`px-2 py-0.5 rounded-md border ${
              telegramConfigured
                ? 'bg-sky-500/25 border-sky-300/40 text-sky-100'
                : 'bg-white/10 border-white/20 text-pink-100'
            }`}
          >
            Telegram: {telegramConfigured ? 'Ready' : 'Set Env Secret'}
          </span>
        </div>
      </div>

      <form onSubmit={handleSaveSettings} className="p-4 sm:p-5 space-y-4">
        {/* Registered Admin Destination Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="rounded-xl bg-[#FFF5F8] border border-pink-200 px-3 py-2.5 flex items-center gap-2.5 min-w-0">
            <Mail className="w-4 h-4 text-[#D81B60] shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                Admin Email
              </p>
              <p className="text-xs font-extrabold text-slate-900 truncate">
                {ownerEmail}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3 py-2.5 flex items-center gap-2.5 min-w-0">
            <MessageCircle className="w-4 h-4 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                Admin WhatsApp
              </p>
              <p className="text-xs font-extrabold text-slate-900 font-mono truncate">
                {ownerWhatsapp}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-sky-50/80 border border-sky-200 px-3 py-2.5 flex items-center gap-2.5 min-w-0">
            <Send className="w-4 h-4 text-sky-700 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                Telegram Chat ID
              </p>
              <p className="text-xs font-extrabold text-slate-900 font-mono truncate">
                {telegramChatId}
              </p>
            </div>
          </div>
        </div>

        {/* Clean Visible Credential Input Boxes (Sensitive Keys Masked) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="quick-emailjs-service"
              className="block text-xs font-bold text-slate-800 mb-1"
            >
              EmailJS Service ID
            </label>
            <input
              id="quick-emailjs-service"
              type="text"
              value={emailjsServiceId}
              onChange={(e) => setEmailjsServiceId(e.target.value)}
              placeholder="e.g. service_xxxxxxx"
              autoComplete="off"
              className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />
          </div>

          <div>
            <label
              htmlFor="quick-emailjs-template"
              className="block text-xs font-bold text-slate-800 mb-1"
            >
              EmailJS Template ID
            </label>
            <input
              id="quick-emailjs-template"
              type="text"
              value={emailjsTemplateId}
              onChange={(e) => setEmailjsTemplateId(e.target.value)}
              placeholder="e.g. template_xxxxxxx"
              autoComplete="off"
              className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />
          </div>

          <div>
            <label
              htmlFor="quick-emailjs-pubkey"
              className="block text-xs font-bold text-slate-800 mb-1"
            >
              EmailJS Public Key
            </label>
            <div className="relative">
              <input
                id="quick-emailjs-pubkey"
                type={showPublicKey ? 'text' : 'password'}
                value={emailjsPublicKey}
                onChange={(e) => setEmailjsPublicKey(e.target.value)}
                placeholder="Paste EmailJS Public Key"
                autoComplete="off"
                className="w-full h-11 pl-3 pr-10 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
              <button
                type="button"
                onClick={() => setShowPublicKey((v) => !v)}
                aria-label={showPublicKey ? 'Hide public key' : 'Show public key'}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                {showPublicKey ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="quick-telegram-token"
              className="block text-xs font-bold text-slate-800 mb-1"
            >
              Telegram Bot Token (Server-Side Secret)
            </label>
            <input
              id="quick-telegram-token"
              type="password"
              readOnly
              value={serverTelegramReady ? '••••••••••••••••' : ''}
              placeholder="Configure TELEGRAM_BOT_TOKEN in Settings → Secrets"
              className="w-full h-11 px-3 rounded-xl bg-slate-100 border border-slate-300 text-xs sm:text-sm font-mono text-slate-700 placeholder:text-slate-400 cursor-not-allowed"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              {serverTelegramReady
                ? 'Active securely on server via process.env.TELEGRAM_BOT_TOKEN.'
                : 'Set TELEGRAM_BOT_TOKEN in Settings → Secrets to enable background Telegram alerts.'}
            </p>
          </div>
        </div>

        {/* Action Buttons: Save Settings + 2 Dedicated Test Buttons */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="submit"
            className="min-h-[44px] h-11 px-4 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
          >
            <Save className="w-4 h-4 shrink-0" />
            <span>Save Settings</span>
          </button>

          <button
            type="button"
            disabled={testingEmail}
            onClick={() => void handleSendTestEmail()}
            className="min-h-[44px] h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
          >
            {testingEmail ? (
              <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
            ) : (
              <Mail className="w-4 h-4 shrink-0 text-[#FFE500]" />
            )}
            <span>
              {testingEmail ? 'Sending Email...' : 'Send Test Email Now'}
            </span>
          </button>

          <button
            type="button"
            disabled={testingTelegram}
            onClick={() => void handleSendTestTelegram()}
            className="min-h-[44px] h-11 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
          >
            {testingTelegram ? (
              <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
            ) : (
              <Send className="w-4 h-4 shrink-0" />
            )}
            <span>
              {testingTelegram
                ? 'Sending Telegram...'
                : 'Send Test Telegram Now'}
            </span>
          </button>
        </div>

        {/* Live Status Banner (Success / Error Reason) */}
        {statusBanner && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-xl px-3.5 py-2.5 border text-xs font-bold flex items-start gap-2 ${
              statusBanner.ok
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-rose-50 border-rose-300 text-rose-900'
            }`}
          >
            {statusBanner.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 leading-snug">
              <span className="uppercase text-[10px] tracking-wide font-extrabold mr-1.5">
                {statusBanner.ok ? 'Success:' : 'Error:'}
              </span>
              <span>{statusBanner.message}</span>
            </div>
          </div>
        )}
      </form>
    </section>
  );
};

import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Info,
  Loader2,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import Navigation from '../sections/Navigation';
import Footer from '../sections/Footer';
import { secureFetch } from '../lib/security';

type Lang = 'en' | 'sw';
type Bi = Record<Lang, string>;
type Status = 'pass' | 'warn' | 'fail' | 'info';

interface CheckResult {
  id: string;
  group: string;
  status: Status;
  value: string | null;
}

interface ScanResult {
  target: { host: string; emailDomain: string; finalUrl: string | null };
  checks: CheckResult[];
  summary: { score: number; passed: number; warnings: number; failed: number; info: number };
  checkedAt: string;
}

// Shared with the cyber hygiene guide so the language choice carries across both pages.
const STORAGE_KEY = 'alux-plaza-hygiene-lang';

function getInitialLang(): Lang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'sw' || saved === 'en') return saved;
  } catch {
    // Storage can be blocked (private mode); fall through to the browser language.
  }
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('sw')
    ? 'sw'
    : 'en';
}

const ui = {
  eyebrow: { en: 'Website self-check', sw: 'Ukaguzi wa tovuti' } as Bi,
  title: {
    en: 'Check your website’s basic security in under a minute.',
    sw: 'Kagua usalama wa msingi wa tovuti yako ndani ya dakika moja.',
  } as Bi,
  lead: {
    en: 'Type your website address. We look at the same things a browser sees and give you a plain-language report with fixes.',
    sw: 'Andika anwani ya tovuti yako. Tunaangalia kile ambacho kivinjari huona na kukupa ripoti rahisi pamoja na njia za kurekebisha.',
  } as Bi,
  langLabel: { en: 'Language', sw: 'Lugha' } as Bi,
  inputLabel: { en: 'Website address', sw: 'Anwani ya tovuti' } as Bi,
  inputHint: { en: 'For example: yourshop.co.ke', sw: 'Kwa mfano: dukalako.co.ke' } as Bi,
  confirm: {
    en: 'I own or manage this website, or I have permission to check it.',
    sw: 'Mimi ni mmiliki au msimamizi wa tovuti hii, au nimepewa ruhusa ya kuikagua.',
  } as Bi,
  submit: { en: 'Check my website', sw: 'Kagua tovuti yangu' } as Bi,
  checking: {
    en: 'Checking. This can take up to 30 seconds.',
    sw: 'Inakagua. Inaweza kuchukua hadi sekunde 30.',
  } as Bi,
  aboutTitle: { en: 'What we do and do not do', sw: 'Tunachofanya na tusichofanya' } as Bi,
  aboutDo: {
    en: 'We load your home page, read your security headers, check your certificate and read your public email DNS records. That is a handful of normal requests.',
    sw: 'Tunafungua ukurasa wako wa mwanzo, tunasoma vichwa vya usalama, tunakagua cheti chako na kusoma rekodi za umma za barua pepe. Ni maombi machache ya kawaida.',
  } as Bi,
  aboutDont: {
    en: 'We never try passwords, guess hidden pages, attack anything, or save your results.',
    sw: 'Hatujaribu nywila, hatubashiri kurasa zilizofichwa, hatushambulii chochote, wala hatuhifadhi matokeo yako.',
  } as Bi,
  score: { en: 'Score', sw: 'Alama' } as Bi,
  checkedSite: { en: 'Checked', sw: 'Imekaguliwa' } as Bi,
  passedLabel: { en: 'passed', sw: 'zimepita' } as Bi,
  warnLabel: { en: 'to review', sw: 'za kuangalia' } as Bi,
  failLabel: { en: 'to fix', sw: 'za kurekebisha' } as Bi,
  howToFix: { en: 'How to fix', sw: 'Jinsi ya kurekebisha' } as Bi,
  again: { en: 'Check another site', sw: 'Kagua tovuti nyingine' } as Bi,
  emailNote: {
    en: 'Email checks use your main domain:',
    sw: 'Ukaguzi wa barua pepe hutumia kikoa chako kikuu:',
  } as Bi,
  limits: {
    en: 'This covers common basics only. A good score does not mean a site cannot be hacked. Results are for the site as it responded just now.',
    sw: 'Hii inahusu mambo ya msingi pekee. Alama nzuri haimaanishi tovuti haiwezi kudukuliwa. Matokeo ni ya jinsi tovuti ilivyojibu sasa hivi.',
  } as Bi,
  ctaTitle: {
    en: 'Want these fixed, or a deeper test?',
    sw: 'Unataka haya yarekebishwe, au jaribio la kina zaidi?',
  } as Bi,
  ctaBody: {
    en: 'A full assessment looks at what this free check cannot, with your written permission.',
    sw: 'Tathmini kamili inaangalia kile ambacho ukaguzi huu wa bure hauwezi, kwa ruhusa yako iliyoandikwa.',
  } as Bi,
  ctaButton: { en: 'Request an assessment', sw: 'Omba tathmini' } as Bi,
  guideLink: {
    en: 'Read the cyber hygiene guide',
    sw: 'Soma mwongozo wa usalama wa kidijitali',
  } as Bi,
};

const statusLabel: Record<Status, Bi> = {
  pass: { en: 'Pass', sw: 'Sawa' },
  warn: { en: 'Review', sw: 'Angalia' },
  fail: { en: 'Fix', sw: 'Rekebisha' },
  info: { en: 'Note', sw: 'Kumbuka' },
};

const statusStyle: Record<Status, { text: string; border: string }> = {
  pass: { text: 'text-site-accent', border: 'border-site-accent/40' },
  warn: { text: 'text-alux-gold', border: 'border-alux-gold/50' },
  fail: { text: 'text-site-high', border: 'border-site-high/50' },
  info: { text: 'text-site-muted', border: 'border-site-rule' },
};

function StatusIcon({ status }: { status: Status }) {
  const cls = 'w-4 h-4 shrink-0';
  if (status === 'pass') return <CheckCircle2 className={cls} aria-hidden="true" />;
  if (status === 'warn') return <AlertTriangle className={cls} aria-hidden="true" />;
  if (status === 'fail') return <XCircle className={cls} aria-hidden="true" />;
  return <Info className={cls} aria-hidden="true" />;
}

const groupOrder = ['connection', 'headers', 'cookies', 'disclosure', 'email', 'contact'];

const groupTitle: Record<string, Bi> = {
  connection: { en: 'Secure connection', sw: 'Muunganisho salama' },
  headers: { en: 'Browser protections', sw: 'Ulinzi wa kivinjari' },
  cookies: { en: 'Cookies', sw: 'Vidakuzi' },
  disclosure: { en: 'Information leaks', sw: 'Uvujaji wa taarifa' },
  email: { en: 'Fake-email protection', sw: 'Ulinzi dhidi ya barua pepe bandia' },
  contact: { en: 'Reporting', sw: 'Kuripoti' },
};

interface CheckText {
  title: Bi;
  fix?: Bi;
}

const checkText: Record<string, CheckText> = {
  https_available: {
    title: { en: 'Site works over HTTPS', sw: 'Tovuti inafanya kazi kwa HTTPS' },
    fix: {
      en: 'Install an HTTPS certificate (free ones come from Let’s Encrypt or Cloudflare) and serve the whole site over HTTPS.',
      sw: 'Weka cheti cha HTTPS (cha bure kinapatikana Let’s Encrypt au Cloudflare) na utumie HTTPS kwenye tovuti nzima.',
    },
  },
  http_redirects_https: {
    title: {
      en: 'http:// sends visitors to https://',
      sw: 'http:// inawapeleka wageni kwenye https://',
    },
    fix: {
      en: 'Make http:// addresses redirect to https://. This is a setting at your host or in Cloudflare.',
      sw: 'Fanya anwani za http:// zielekezwe kwenda https://. Ni mpangilio kwa mwenyeji wako au Cloudflare.',
    },
  },
  tls_valid: {
    title: { en: 'Security certificate is valid', sw: 'Cheti cha usalama ni halali' },
    fix: {
      en: 'Replace the certificate. It is invalid, self-signed, expired, or issued for a different name.',
      sw: 'Badilisha cheti. Si halali, kimejitengenezea chenyewe, kimeisha muda, au ni cha jina tofauti.',
    },
  },
  tls_expiry: {
    title: { en: 'Certificate is not about to expire', sw: 'Cheti hakikaribii kuisha muda' },
    fix: {
      en: 'Renew the certificate now and turn on automatic renewal.',
      sw: 'Sasisha cheti sasa na uwashe usasishaji wa kiotomatiki.',
    },
  },
  mixed_content: {
    title: {
      en: 'No insecure content on secure pages',
      sw: 'Hakuna maudhui yasiyo salama kwenye kurasa salama',
    },
    fix: {
      en: 'Load every script, style and image over https://. Insecure parts can be blocked or tampered with.',
      sw: 'Pakia kila script, mtindo na picha kupitia https://. Sehemu zisizo salama zinaweza kuzuiwa au kubadilishwa.',
    },
  },
  hsts: {
    title: {
      en: 'Browsers are told to always use HTTPS',
      sw: 'Vivinjari vinaambiwa kutumia HTTPS kila wakati',
    },
    fix: {
      en: 'Add the Strict-Transport-Security header with max-age of at least 15552000 (180 days).',
      sw: 'Ongeza kichwa cha Strict-Transport-Security chenye max-age ya angalau 15552000 (siku 180).',
    },
  },
  csp: {
    title: { en: 'Content Security Policy', sw: 'Sera ya Usalama wa Maudhui (CSP)' },
    fix: {
      en: 'Add a Content-Security-Policy header. Start in report-only mode and avoid unsafe-inline and unsafe-eval.',
      sw: 'Ongeza kichwa cha Content-Security-Policy. Anza kwa hali ya kuripoti tu na uepuke unsafe-inline na unsafe-eval.',
    },
  },
  frame_protection: {
    title: { en: 'Protection against clickjacking', sw: 'Ulinzi dhidi ya udanganyifu wa kubofya' },
    fix: {
      en: 'Add X-Frame-Options: DENY (or a CSP frame-ancestors rule) so others cannot embed your site to trick visitors.',
      sw: 'Ongeza X-Frame-Options: DENY (au kanuni ya CSP frame-ancestors) ili wengine wasiweke tovuti yako ndani ya yao kuwadanganya wageni.',
    },
  },
  nosniff: {
    title: {
      en: 'Browsers cannot guess file types',
      sw: 'Vivinjari haviwezi kubashiri aina za faili',
    },
    fix: {
      en: 'Add X-Content-Type-Options: nosniff.',
      sw: 'Ongeza X-Content-Type-Options: nosniff.',
    },
  },
  referrer_policy: {
    title: {
      en: 'Referrer policy limits shared links',
      sw: 'Sera ya referrer inapunguza taarifa za viungo',
    },
    fix: {
      en: 'Add Referrer-Policy: strict-origin-when-cross-origin.',
      sw: 'Ongeza Referrer-Policy: strict-origin-when-cross-origin.',
    },
  },
  permissions_policy: {
    title: { en: 'Permissions policy (optional)', sw: 'Sera ya ruhusa (si lazima)' },
    fix: {
      en: 'Optional: a Permissions-Policy header limits camera, microphone and location access.',
      sw: 'Si lazima: kichwa cha Permissions-Policy hupunguza ufikiaji wa kamera, maikrofoni na eneo.',
    },
  },
  cookies: {
    title: { en: 'Cookies on the home page', sw: 'Vidakuzi kwenye ukurasa wa mwanzo' },
  },
  cookie_secure: {
    title: { en: 'Cookies only travel over HTTPS', sw: 'Vidakuzi husafiri kwa HTTPS pekee' },
    fix: {
      en: 'Set the Secure flag on every cookie so it is only sent over HTTPS.',
      sw: 'Weka alama ya Secure kwenye kila kidakuzi ili kitumwe kwa HTTPS pekee.',
    },
  },
  cookie_httponly: {
    title: {
      en: 'Cookies hidden from page scripts',
      sw: 'Vidakuzi vimefichwa kutoka kwa script za ukurasa',
    },
    fix: {
      en: 'Set HttpOnly on cookies that JavaScript does not need, especially login cookies.',
      sw: 'Weka HttpOnly kwenye vidakuzi ambavyo JavaScript haihitaji, hasa vya kuingia.',
    },
  },
  cookie_samesite: {
    title: {
      en: 'Cookies limited to your own site',
      sw: 'Vidakuzi vimewekewa mipaka kwa tovuti yako',
    },
    fix: {
      en: 'Set SameSite=Lax (or Strict) on your cookies.',
      sw: 'Weka SameSite=Lax (au Strict) kwenye vidakuzi vyako.',
    },
  },
  server_version: {
    title: { en: 'Server version is not shown', sw: 'Toleo la seva halionyeshwi' },
    fix: {
      en: 'Hide the version number in the Server header and keep the software updated.',
      sw: 'Ficha namba ya toleo kwenye kichwa cha Server na uendelee kusasisha programu.',
    },
  },
  tech_disclosure: {
    title: { en: 'Software details are not shown', sw: 'Maelezo ya programu hayaonyeshwi' },
    fix: {
      en: 'Remove X-Powered-By and the version in generator tags (for example WordPress). Keep everything updated.',
      sw: 'Ondoa X-Powered-By na toleo kwenye vitambulisho vya generator (mfano WordPress). Endelea kusasisha kila kitu.',
    },
  },
  spf: {
    title: {
      en: 'SPF record (who may send your email)',
      sw: 'Rekodi ya SPF (nani anaweza kutuma barua pepe zako)',
    },
    fix: {
      en: 'Publish an SPF record for your email domain so others cannot easily send mail pretending to be you. Your email provider documents the exact value.',
      sw: 'Weka rekodi ya SPF kwa kikoa chako cha barua pepe ili wengine wasitume barua wakijifanya wewe. Mtoa huduma wako wa barua pepe ana thamani kamili.',
    },
  },
  dmarc: {
    title: {
      en: 'DMARC record (what to do with fake email)',
      sw: 'Rekodi ya DMARC (cha kufanya na barua bandia)',
    },
    fix: {
      en: 'Publish a DMARC record. Start with p=none to watch, then move to quarantine or reject.',
      sw: 'Weka rekodi ya DMARC. Anza na p=none kuangalia, kisha uhamie quarantine au reject.',
    },
  },
  security_txt: {
    title: { en: 'security.txt contact for reports', sw: 'Mawasiliano ya security.txt kwa ripoti' },
    fix: {
      en: 'Optional: publish /.well-known/security.txt so people can report problems to you.',
      sw: 'Si lazima: weka /.well-known/security.txt ili watu waweze kukuripotia matatizo.',
    },
  },
};

const errorText: Record<string, Bi> = {
  invalid_target: {
    en: 'Enter a website address such as yourshop.co.ke. IP addresses and special ports are not accepted.',
    sw: 'Andika anwani ya tovuti kama dukalako.co.ke. Anwani za IP na milango maalum hazikubaliwi.',
  },
  not_confirmed: {
    en: 'Please tick the box to confirm you may check this website.',
    sw: 'Tafadhali weka alama kwenye kisanduku kuthibitisha kuwa unaruhusiwa kukagua tovuti hii.',
  },
  blocked_target: {
    en: 'That address cannot be checked.',
    sw: 'Anwani hiyo haiwezi kukaguliwa.',
  },
  unresolvable: {
    en: 'We could not find that website. Check the spelling.',
    sw: 'Hatukuipata tovuti hiyo. Hakikisha tahajia ni sahihi.',
  },
  unreachable: {
    en: 'The website did not respond to us. It may be down, or it may block automated visitors.',
    sw: 'Tovuti haikutujibu. Huenda imezimika, au inazuia wageni wa kiotomatiki.',
  },
  timeout: {
    en: 'The check took too long. Please try again.',
    sw: 'Ukaguzi ulichukua muda mrefu. Tafadhali jaribu tena.',
  },
  busy: {
    en: 'The checker is busy. Please try again in a minute.',
    sw: 'Kikaguzi kina shughuli nyingi. Tafadhali jaribu tena baada ya dakika moja.',
  },
  rate_limited: {
    en: 'You have used all your checks for now. Please try again in about 15 minutes.',
    sw: 'Umetumia ukaguzi wako wote kwa sasa. Tafadhali jaribu tena baada ya dakika 15 hivi.',
  },
  target_rate_limited: {
    en: 'This website was checked many times recently. Please try again later.',
    sw: 'Tovuti hii imekaguliwa mara nyingi hivi karibuni. Tafadhali jaribu tena baadaye.',
  },
  blocked: {
    en: 'The request was blocked. Please check the address and try again.',
    sw: 'Ombi lilizuiwa. Tafadhali hakiki anwani na ujaribu tena.',
  },
  network: {
    en: 'Could not reach the checker. Check your connection and try again.',
    sw: 'Hatukuweza kufikia kikaguzi. Angalia mtandao wako na ujaribu tena.',
  },
  internal: {
    en: 'Something went wrong. Please try again.',
    sw: 'Kuna hitilafu. Tafadhali jaribu tena.',
  },
};

function verdict(score: number): Bi {
  if (score >= 85)
    return { en: 'Good basics. Keep them up.', sw: 'Misingi mizuri. Endelea hivyo.' };
  if (score >= 60) return { en: 'Some gaps to close.', sw: 'Kuna mapengo ya kuziba.' };
  return { en: 'Needs attention soon.', sw: 'Inahitaji kushughulikiwa hivi karibuni.' };
}

type Phase = 'idle' | 'loading' | 'done' | 'error';

// Moves keyboard and screen-reader focus to the result (or error) when it appears.
function focusOnMount(el: HTMLElement | null) {
  if (el) el.focus();
}

export default function SelfCheckPage() {
  const [lang, setLang] = useState<Lang>(getInitialLang);
  const [url, setUrl] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [errorCode, setErrorCode] = useState('internal');
  const [result, setResult] = useState<ScanResult | null>(null);

  useEffect(() => {
    const previous = document.title;
    document.title =
      lang === 'sw'
        ? 'Ukaguzi wa tovuti | Alux Plaza'
        : 'Free website security self-check | Alux Plaza';
    return () => {
      document.title = previous;
    };
  }, [lang]);

  const chooseLang = (next: Lang) => {
    setLang(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The language still changes for this visit if storage is unavailable.
    }
  };

  const fail = (code: string) => {
    setErrorCode(code in errorText ? code : 'internal');
    setPhase('error');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (phase === 'loading') return;
    if (!url.trim()) return fail('invalid_target');
    if (!confirmed) return fail('not_confirmed');

    setPhase('loading');
    setResult(null);
    try {
      const res = await secureFetch('/api/self-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), confirmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // The site's firewall answers with a plain "Request blocked." message.
        return fail(
          typeof data.error === 'string' && data.error in errorText
            ? data.error
            : res.status === 403
              ? 'blocked'
              : 'internal'
        );
      }
      setResult(data.result as ScanResult);
      setPhase('done');
    } catch {
      fail('network');
    }
  };

  const reset = () => {
    setPhase('idle');
    setResult(null);
    setUrl('');
    setConfirmed(false);
  };

  const langButton = (value: Lang, label: string) => (
    <button
      type="button"
      onClick={() => chooseLang(value)}
      aria-pressed={lang === value}
      lang={value}
      className={`min-h-11 px-4 font-head text-sm font-semibold rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent ${
        lang === value
          ? 'bg-site-accent text-site-base'
          : 'text-site-muted hover:text-site-text border border-site-rule'
      }`}
    >
      {label}
    </button>
  );

  const grouped = result
    ? [
        ...groupOrder,
        ...Array.from(new Set(result.checks.map((c) => c.group))).filter(
          (g) => !groupOrder.includes(g)
        ),
      ]
        .map((group) => ({ group, checks: result.checks.filter((c) => c.group === group) }))
        .filter((g) => g.checks.length > 0)
    : [];

  const inputClass =
    'w-full min-h-12 px-4 rounded border border-site-rule bg-site-base text-site-text font-text placeholder:text-site-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent';

  return (
    <div className="min-h-screen bg-site-base text-site-text">
      <Navigation />
      <main lang={lang} className="pt-28 pb-20">
        <div className="max-w-4xl mx-auto px-5 sm:px-8">
          <header className="mb-10">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
              <p className="font-mono text-sm text-site-accent">{ui.eyebrow[lang]}</p>
              <div className="flex items-center gap-2" role="group" aria-label={ui.langLabel[lang]}>
                {langButton('en', 'English')}
                {langButton('sw', 'Kiswahili')}
              </div>
            </div>
            <h1 className="font-head font-semibold text-3xl sm:text-5xl leading-tight tracking-tight">
              {ui.title[lang]}
            </h1>
            <p className="font-text text-lg text-site-muted mt-5 max-w-2xl leading-relaxed">
              {ui.lead[lang]}
            </p>
          </header>

          {/* Form */}
          <form
            onSubmit={handleSubmit}
            noValidate
            className="rounded-lg border border-site-rule bg-site-raised p-6 sm:p-8 mb-6"
          >
            <label htmlFor="self-check-url" className="block font-head font-semibold mb-2">
              {ui.inputLabel[lang]}
            </label>
            <input
              id="self-check-url"
              name="url"
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={253}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="yourshop.co.ke"
              aria-describedby="self-check-hint"
              className={inputClass}
            />
            <p id="self-check-hint" className="font-text text-sm text-site-muted mt-2">
              {ui.inputHint[lang]}
            </p>

            <label className="flex items-start gap-4 mt-5 min-h-12 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-1 w-5 h-5 shrink-0 accent-[#00d4ff]"
              />
              <span className="font-text leading-relaxed">{ui.confirm[lang]}</span>
            </label>

            <button
              type="submit"
              disabled={phase === 'loading'}
              className="inline-flex items-center justify-center gap-2 mt-6 min-h-12 px-6 rounded bg-site-accent text-site-base font-head font-semibold hover:bg-site-accent-hover transition-colors disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-text"
            >
              {phase === 'loading' && (
                <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
              )}
              {phase === 'loading' ? ui.checking[lang] : ui.submit[lang]}
            </button>
          </form>

          <section className="mb-12 rounded-lg border border-site-rule p-6">
            <h2 className="font-head font-semibold text-lg">{ui.aboutTitle[lang]}</h2>
            <p className="font-text text-site-muted mt-3 leading-relaxed">{ui.aboutDo[lang]}</p>
            <p className="font-text text-site-muted mt-2 leading-relaxed">{ui.aboutDont[lang]}</p>
          </section>

          {/* Errors */}
          <div aria-live="polite">
            {phase === 'error' && (
              <div
                role="alert"
                className="mb-12 rounded-lg border border-site-high/50 bg-site-raised p-6 flex gap-4"
              >
                <XCircle className="w-6 h-6 text-site-high shrink-0" aria-hidden="true" />
                <p
                  ref={focusOnMount}
                  tabIndex={-1}
                  className="font-text leading-relaxed focus:outline-none"
                >
                  {errorText[errorCode][lang]}
                </p>
              </div>
            )}

            {/* Results */}
            {phase === 'done' && result && (
              <section aria-labelledby="result-title" className="mb-12">
                <div className="rounded-lg border border-site-accent/25 bg-site-raised p-6 sm:p-8 mb-8">
                  <h2
                    id="result-title"
                    ref={focusOnMount}
                    tabIndex={-1}
                    className="font-head font-semibold text-2xl focus:outline-none"
                  >
                    {verdict(result.summary.score)[lang]}
                  </h2>
                  <p className="font-mono text-sm text-site-muted mt-2 break-all">
                    {ui.checkedSite[lang]}: {result.target.host}
                  </p>
                  <div className="flex flex-wrap items-end gap-x-8 gap-y-4 mt-6">
                    <div>
                      <p className="font-text text-sm text-site-muted">{ui.score[lang]}</p>
                      <p className="font-head font-semibold text-5xl text-site-accent">
                        {result.summary.score}
                        <span className="text-xl text-site-muted"> / 100</span>
                      </p>
                    </div>
                    <ul className="flex flex-wrap gap-x-6 gap-y-2 font-text">
                      <li className="text-site-accent">
                        {result.summary.passed} {ui.passedLabel[lang]}
                      </li>
                      <li className="text-alux-gold">
                        {result.summary.warnings} {ui.warnLabel[lang]}
                      </li>
                      <li className="text-site-high">
                        {result.summary.failed} {ui.failLabel[lang]}
                      </li>
                    </ul>
                  </div>
                  <div
                    className="mt-6 h-2 rounded-full bg-site-rule overflow-hidden"
                    role="img"
                    aria-label={`${ui.score[lang]} ${result.summary.score} / 100`}
                  >
                    <div
                      className="h-full bg-site-accent transition-all duration-500"
                      style={{ width: `${Math.max(0, Math.min(100, result.summary.score))}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-10">
                  {grouped.map(({ group, checks }) => (
                    <div key={group}>
                      <h3 className="font-head font-semibold text-xl mb-4">
                        {groupTitle[group]?.[lang] ?? group}
                      </h3>
                      <ul className="space-y-3">
                        {checks.map((c) => {
                          const text = checkText[c.id];
                          const style = statusStyle[c.status];
                          const showFix = (c.status === 'warn' || c.status === 'fail') && text?.fix;
                          return (
                            <li
                              key={c.id}
                              className={`rounded-lg border ${style.border} bg-site-raised p-4 sm:p-5`}
                            >
                              <div className="flex items-start gap-3">
                                <span
                                  className={`inline-flex items-center gap-1.5 font-head text-sm font-semibold shrink-0 min-w-24 ${style.text}`}
                                >
                                  <StatusIcon status={c.status} />
                                  {statusLabel[c.status][lang]}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="font-head font-semibold">
                                    {text?.title[lang] ?? c.id}
                                  </p>
                                  {c.value && (
                                    <p className="font-mono text-sm text-site-muted mt-1 break-words">
                                      {c.value}
                                    </p>
                                  )}
                                  {showFix && (
                                    <p className="font-text text-site-text mt-3 leading-relaxed">
                                      <span className="font-semibold">{ui.howToFix[lang]}: </span>
                                      {text.fix![lang]}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                      {group === 'email' && (
                        <p className="font-text text-sm text-site-muted mt-3">
                          {ui.emailNote[lang]}{' '}
                          <span className="font-mono">{result.target.emailDomain}</span>
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={reset}
                  className="inline-flex items-center gap-2 mt-8 min-h-11 font-head text-sm text-site-muted hover:text-site-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent rounded"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  {ui.again[lang]}
                </button>

                <p className="font-text text-sm text-site-muted mt-6 leading-relaxed">
                  {ui.limits[lang]}
                </p>
              </section>
            )}
          </div>

          {/* CTA */}
          <section className="rounded-lg border border-site-rule bg-site-raised p-6 sm:p-8">
            <h2 className="font-head font-semibold text-2xl">{ui.ctaTitle[lang]}</h2>
            <p className="font-text text-site-muted mt-3 max-w-xl leading-relaxed">
              {ui.ctaBody[lang]}
            </p>
            <div className="flex flex-wrap items-center gap-x-8 gap-y-4 mt-6">
              <Link
                to="/#contact"
                className="inline-flex items-center gap-2 min-h-12 px-6 rounded bg-site-accent text-site-base font-head font-semibold hover:bg-site-accent-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-text"
              >
                {ui.ctaButton[lang]}
                <ArrowRight className="w-5 h-5" aria-hidden="true" />
              </Link>
              <Link
                to="/cyber-hygiene"
                className="font-head text-sm text-site-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent rounded"
              >
                {ui.guideLink[lang]}
              </Link>
            </div>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}

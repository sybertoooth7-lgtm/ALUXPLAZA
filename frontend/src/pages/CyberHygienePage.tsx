import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Building2,
  Check,
  ChevronDown,
  HardDrive,
  KeyRound,
  MailWarning,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Wifi,
} from 'lucide-react';
import Navigation from '../sections/Navigation';
import Footer from '../sections/Footer';

type Lang = 'en' | 'sw';
type Bi = Record<Lang, string>;

// Language is local to this page on purpose. The site has no app-wide language
// provider, so this page keeps its own choice rather than depending on one.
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
  eyebrow: { en: 'Cyber hygiene', sw: 'Usalama wa Kidijitali' } as Bi,
  title: {
    en: 'Stay safe online. Simple habits that work in Kenya.',
    sw: 'Kaa salama mtandaoni. Tabia rahisi zinazofaa Kenya.',
  } as Bi,
  lead: {
    en: 'Most attacks on people and small businesses here are tricks, not hacking. These habits stop most of them.',
    sw: 'Mashambulizi mengi dhidi ya watu na biashara ndogo hapa ni ujanja, si udukuzi. Tabia hizi huzuia mengi yao.',
  } as Bi,
  langLabel: { en: 'Language', sw: 'Lugha' } as Bi,
  emergencyTitle: { en: 'Been scammed? Act fast.', sw: 'Umetapeliwa? Chukua hatua haraka.' } as Bi,
  guideTitle: { en: 'The habits', sw: 'Tabia za msingi' } as Bi,
  guideHint: { en: 'Tap a topic to open it.', sw: 'Bonyeza mada ili kuifungua.' } as Bi,
  checkTitle: { en: 'Your 8-point check', sw: 'Ukaguzi wako wa pointi 8' } as Bi,
  checkHint: {
    en: 'Tick what you already do. Nothing is saved or sent.',
    sw: 'Tia alama kwa unachofanya tayari. Hakuna kinachohifadhiwa wala kutumwa.',
  } as Bi,
  reset: { en: 'Start again', sw: 'Anza upya' } as Bi,
  ctaTitle: {
    en: 'Want your business checked properly?',
    sw: 'Unataka biashara yako ikaguliwe ipasavyo?',
  } as Bi,
  ctaBody: {
    en: 'Our quick check and assessments are built for Kenyan small businesses.',
    sw: 'Ukaguzi wetu wa haraka na tathmini zimeundwa kwa biashara ndogo za Kenya.',
  } as Bi,
  ctaButton: { en: 'Request an assessment', sw: 'Omba tathmini' } as Bi,
  selfCheck: { en: 'Check your website free', sw: 'Kagua tovuti yako bure' } as Bi,
  note: {
    en: 'General guidance, not legal advice. Contact details last checked December 2026. Airtel and other networks: report to your own provider.',
    sw: 'Mwongozo wa jumla, si ushauri wa kisheria. Namba za mawasiliano zilihakikiwa mwisho Desemba 2026. Watumiaji wa Airtel na mitandao mingine: ripoti kwa mtoa huduma wako.',
  } as Bi,
  call: { en: 'Call', sw: 'Piga' } as Bi,
  textTo: { en: 'Text', sw: 'Tuma SMS' } as Bi,
  whatsapp: { en: 'WhatsApp', sw: 'WhatsApp' } as Bi,
};

interface Step {
  text: Bi;
  action?: { label: Bi; value: string; href: string };
}

const emergencySteps: Step[] = [
  {
    text: {
      en: 'Tell your provider now. Safaricom: call 100 (prepaid) or 200 (postpaid). Forwarding the scam SMS to 333 is free.',
      sw: 'Mjulishe mtoa huduma wako sasa. Safaricom: piga 100 (malipo ya awali) au 200 (malipo ya baadaye). Kutuma SMS ya ulaghai kwa 333 ni bure.',
    },
    action: {
      label: { en: 'Call', sw: 'Piga' },
      value: '100',
      href: 'tel:100',
    },
  },
  {
    text: {
      en: 'Tell your bank or mobile lender if card, account or loan details were shared. Change the PIN or password.',
      sw: 'Mjulishe benki yako au mkopeshaji wa simu kama ulitoa taarifa za kadi, akaunti au mkopo. Badilisha PIN au nywila.',
    },
  },
  {
    text: {
      en: 'Report to the police. DCI line is free and can be anonymous. If you lost money, also go to a police station and ask for an OB number.',
      sw: 'Ripoti polisi. Laini ya DCI ni bure na unaweza kuripoti bila kujitambulisha. Ukipoteza pesa, nenda pia kituo cha polisi uombe namba ya OB.',
    },
    action: {
      label: { en: 'Call DCI', sw: 'Piga DCI' },
      value: '0800 722 203',
      href: 'tel:0800722203',
    },
  },
  {
    text: {
      en: 'Keep proof: screenshots, the scammer’s number, and the original messages. Do not delete them.',
      sw: 'Hifadhi ushahidi: picha za skrini, namba ya tapeli, na jumbe asili. Usizifute.',
    },
  },
];

interface Topic {
  id: string;
  icon: ReactNode;
  title: Bi;
  rule: Bi;
  tips: Record<Lang, string[]>;
}

const iconClass = 'w-5 h-5';

const topics: Topic[] = [
  {
    id: 'mpesa',
    icon: <Banknote className={iconClass} />,
    title: { en: 'M-Pesa and phone scams', sw: 'Ulaghai wa M-Pesa na simu' },
    rule: {
      en: 'No one real will ever ask for your PIN.',
      sw: 'Mtu halisi hawezi kamwe kukuomba PIN yako.',
    },
    tips: {
      en: [
        'Safaricom staff never ask for your M-Pesa PIN, SIM passcode or password. Hang up.',
        'Safaricom only calls from 0722 000 000. Anyone else calling “from Safaricom” is a fraudster.',
        '“I sent money by mistake”: check your own M-Pesa messages and balance first. Do not refund. Ask them to forward the message to 456, or call Safaricom.',
        'A real M-Pesa message comes from “M-PESA”, not from a person’s number.',
        'Fake “increase your Fuliza limit” links, prizes and “pay a fee to get your money” are all scams.',
        'Forward any scam SMS to 333 (free). It helps get the number blocked.',
      ],
      sw: [
        'Wafanyakazi wa Safaricom hawaombi PIN ya M-Pesa, nenosiri la SIM wala nywila. Kata simu.',
        'Safaricom hupiga simu kutoka 0722 000 000 pekee. Mtu mwingine anayepiga “kutoka Safaricom” ni tapeli.',
        '“Nimetuma pesa kimakosa”: angalia kwanza jumbe na salio lako la M-Pesa. Usirudishe pesa. Mwambie atume ujumbe huo kwa 456, au piga Safaricom.',
        'Ujumbe halisi wa M-Pesa unatoka “M-PESA”, si namba ya mtu.',
        'Viungo bandia vya “ongeza kikomo cha Fuliza”, zawadi, na “lipa ada upate pesa zako” ni ulaghai.',
        'Tuma SMS yoyote ya ulaghai kwa 333 (bure). Husaidia namba kufungwa.',
      ],
    },
  },
  {
    id: 'passwords',
    icon: <KeyRound className={iconClass} />,
    title: { en: 'Passwords', sw: 'Nywila' },
    rule: {
      en: 'Long, different for every account.',
      sw: 'Ndefu, na tofauti kwa kila akaunti.',
    },
    tips: {
      en: [
        'Use a phrase of 14+ characters, like three random words and a number.',
        'Never reuse a password. One leak should not open all your accounts.',
        'A password manager (Bitwarden is free) remembers them for you.',
        'Do not use your name, birthday, phone number or “123456”.',
      ],
      sw: [
        'Tumia sentensi ya herufi 14 au zaidi, kama maneno matatu yasiyohusiana na namba.',
        'Usitumie nywila ile ile mara mbili. Uvujaji mmoja usifungue akaunti zako zote.',
        'Kidhibiti cha nywila (Bitwarden ni bure) hukukumbushia.',
        'Usitumie jina lako, tarehe ya kuzaliwa, namba ya simu wala “123456”.',
      ],
    },
  },
  {
    id: 'twostep',
    icon: <ShieldCheck className={iconClass} />,
    title: { en: 'Two-step login', sw: 'Uthibitishaji wa hatua mbili' },
    rule: {
      en: 'A stolen password alone should not be enough.',
      sw: 'Nywila iliyoibwa pekee isitoshe.',
    },
    tips: {
      en: [
        'Turn it on for your email first, then WhatsApp, Facebook, Instagram and your bank.',
        'In WhatsApp: Settings, Account, Two-step verification.',
        'An authenticator app is safer than SMS codes. Never read a code out to anyone.',
        'Your email is the key to every other account. Protect it most.',
      ],
      sw: [
        'Iwashe kwanza kwenye barua pepe yako, kisha WhatsApp, Facebook, Instagram na benki.',
        'WhatsApp: Settings, Account, Two-step verification.',
        'Programu ya uthibitishaji ni salama kuliko misimbo ya SMS. Usimsomee mtu yeyote msimbo.',
        'Barua pepe yako ni ufunguo wa akaunti zote nyingine. Ilinde zaidi.',
      ],
    },
  },
  {
    id: 'links',
    icon: <MailWarning className={iconClass} />,
    title: { en: 'Links, SMS and email', sw: 'Viungo, SMS na barua pepe' },
    rule: {
      en: 'Hurry and fear are the scammer’s tools. Stop first.',
      sw: 'Haraka na hofu ni silaha za tapeli. Simama kwanza.',
    },
    tips: {
      en: [
        'Do not tap links in unexpected SMS, WhatsApp or email. Open the official app yourself.',
        'Check the sender and the web address. Small spelling changes are a warning sign.',
        'A message that says “urgent”, “you won” or “your account will close” is a red flag.',
        'Fake friend accounts asking for money: call your friend on their usual number.',
        'Use only loan apps licensed by the Central Bank of Kenya. Fake apps steal your contacts and shame you to them.',
      ],
      sw: [
        'Usibonyeze viungo katika SMS, WhatsApp au barua pepe usiyotarajia. Fungua programu rasmi mwenyewe.',
        'Angalia mtumaji na anwani ya tovuti. Makosa madogo ya tahajia ni onyo.',
        'Ujumbe wenye “haraka”, “umeshinda” au “akaunti yako itafungwa” ni ishara mbaya.',
        'Akaunti bandia za marafiki zinazoomba pesa: mpigie rafiki yako kwa namba yake ya kawaida.',
        'Tumia programu za mikopo zilizoidhinishwa na Benki Kuu ya Kenya pekee. Programu bandia huiba mawasiliano yako na kukuaibisha kwao.',
      ],
    },
  },
  {
    id: 'phone',
    icon: <Smartphone className={iconClass} />,
    title: { en: 'Your phone', sw: 'Simu yako' },
    rule: {
      en: 'Your phone holds your money, your chats and your email.',
      sw: 'Simu yako ina pesa zako, mazungumzo yako na barua pepe yako.',
    },
    tips: {
      en: [
        'Use a screen lock (PIN or fingerprint) and a SIM PIN.',
        'Install updates when they appear. They close security holes.',
        'Install apps from Google Play or the App Store only. Avoid APK files sent on WhatsApp or Telegram.',
        'Turn on Find My Device so you can lock or wipe a lost phone.',
        'If your phone suddenly loses network for no reason, call your provider quickly. It can be a SIM swap.',
      ],
      sw: [
        'Weka kufuli ya skrini (PIN au alama ya kidole) na PIN ya SIM.',
        'Sakinisha masasisho yanapotokea. Huziba mianya ya usalama.',
        'Pakua programu kutoka Google Play au App Store pekee. Epuka faili za APK zinazotumwa WhatsApp au Telegram.',
        'Washa Find My Device ili uweze kufunga au kufuta simu iliyopotea.',
        'Simu ikipoteza mtandao ghafla bila sababu, wasiliana na mtoa huduma haraka. Inaweza kuwa SIM swap.',
      ],
    },
  },
  {
    id: 'wifi',
    icon: <Wifi className={iconClass} />,
    title: { en: 'Public Wi-Fi', sw: 'Wi-Fi ya umma' },
    rule: {
      en: 'Do money on your own data, not free Wi-Fi.',
      sw: 'Fanya miamala ya pesa kwa data yako mwenyewe, si Wi-Fi ya bure.',
    },
    tips: {
      en: [
        'Avoid banking and M-Pesa on café, bus-stop or hotel Wi-Fi.',
        'Use your own mobile data for anything with money or passwords.',
        'If you must use public Wi-Fi, use a trusted VPN and check for the padlock (https).',
        'Switch Wi-Fi and Bluetooth off when you are not using them.',
      ],
      sw: [
        'Epuka benki na M-Pesa kwenye Wi-Fi ya mkahawa, kituo cha basi au hoteli.',
        'Tumia data yako mwenyewe kwa chochote chenye pesa au nywila.',
        'Ukilazimika kutumia Wi-Fi ya umma, tumia VPN inayoaminika na uangalie kufuli (https).',
        'Zima Wi-Fi na Bluetooth usipoitumia.',
      ],
    },
  },
  {
    id: 'backup',
    icon: <HardDrive className={iconClass} />,
    title: { en: 'Backups', sw: 'Nakala rudufu' },
    rule: {
      en: 'If it is lost or locked, a backup saves you.',
      sw: 'Ikipotea au ikifungwa, nakala rudufu inakuokoa.',
    },
    tips: {
      en: [
        'Back up photos, contacts and important documents every week.',
        'The 3-2-1 rule: 3 copies, on 2 different kinds of storage, 1 kept somewhere else.',
        'Test a restore once. A backup you cannot open is not a backup.',
        'Ransomware locks your files. A clean backup means you do not pay.',
      ],
      sw: [
        'Hifadhi nakala ya picha, mawasiliano na hati muhimu kila wiki.',
        'Kanuni ya 3-2-1: nakala 3, kwenye aina 2 tofauti za hifadhi, 1 mahali pengine.',
        'Jaribu kurejesha nakala mara moja. Nakala usiyoweza kufungua si nakala.',
        'Ransomware hufunga faili zako. Nakala safi inamaanisha hulipi.',
      ],
    },
  },
  {
    id: 'business',
    icon: <Building2 className={iconClass} />,
    title: { en: 'Small business', sw: 'Biashara ndogo' },
    rule: {
      en: 'Your customers’ data is your responsibility.',
      sw: 'Data ya wateja wako ni jukumu lako.',
    },
    tips: {
      en: [
        'Every staff member gets their own login. No shared passwords.',
        'Remove access the day someone leaves.',
        'Train staff for 30 minutes on phishing and fake M-Pesa messages.',
        'The Data Protection Act, 2019 covers customer personal data. Check at odpc.go.ke whether your business must register with the Data Commissioner.',
        'Have a written plan for what to do if you are hacked, and who to call.',
      ],
      sw: [
        'Kila mfanyakazi apewe akaunti yake. Hakuna nywila ya pamoja.',
        'Ondoa ufikiaji siku mtu anapoondoka.',
        'Wafundishe wafanyakazi dakika 30 kuhusu ulaghai wa barua pepe na jumbe bandia za M-Pesa.',
        'Sheria ya Ulinzi wa Data, 2019 inahusu data binafsi ya wateja. Angalia odpc.go.ke kujua kama biashara yako inapaswa kusajiliwa kwa Kamishna wa Data.',
        'Kuwa na mpango ulioandikwa wa kufanya ukidukuliwa, na nani wa kumpigia.',
      ],
    },
  },
];

const checks: Bi[] = [
  {
    en: 'My email password is long and used nowhere else.',
    sw: 'Nywila ya barua pepe yangu ni ndefu na siitumii kwingine.',
  },
  {
    en: 'Two-step login is on for my email and WhatsApp.',
    sw: 'Uthibitishaji wa hatua mbili umewashwa kwenye barua pepe na WhatsApp yangu.',
  },
  {
    en: 'I never share my M-Pesa PIN or any code, even with “Safaricom”.',
    sw: 'Siwahi kutoa PIN ya M-Pesa au msimbo wowote, hata kwa “Safaricom”.',
  },
  {
    en: 'My phone has a screen lock and is up to date.',
    sw: 'Simu yangu ina kufuli ya skrini na imesasishwa.',
  },
  {
    en: 'I only install apps from Google Play or the App Store.',
    sw: 'Napakua programu kutoka Google Play au App Store pekee.',
  },
  {
    en: 'I backed up my important files in the last month.',
    sw: 'Nimehifadhi nakala ya faili zangu muhimu ndani ya mwezi uliopita.',
  },
  {
    en: 'Each person in my business has their own login.',
    sw: 'Kila mtu katika biashara yangu ana akaunti yake.',
  },
  {
    en: 'I know where to report a scam: 333 and DCI 0800 722 203.',
    sw: 'Najua mahali pa kuripoti ulaghai: 333 na DCI 0800 722 203.',
  },
];

function verdict(done: number, total: number): Bi {
  if (done === total) {
    return { en: 'Strong habits. Keep them up.', sw: 'Tabia nzuri. Zidumishe.' };
  }
  if (done >= total - 3) {
    return {
      en: 'Good start. Close the last few gaps.',
      sw: 'Mwanzo mzuri. Ziba mapengo machache yaliyobaki.',
    };
  }
  return {
    en: 'Several gaps. Start with the first unticked item.',
    sw: 'Kuna mapengo mengi. Anza na kipengee cha kwanza kisicho na alama.',
  };
}

export default function CyberHygienePage() {
  const [lang, setLang] = useState<Lang>(getInitialLang);
  const [openId, setOpenId] = useState<string | null>('mpesa');
  const [ticked, setTicked] = useState<boolean[]>(() => checks.map(() => false));

  useEffect(() => {
    const previous = document.title;
    document.title =
      lang === 'sw'
        ? 'Usalama wa Kidijitali | Alux Plaza'
        : 'Cyber hygiene guide for Kenya | Alux Plaza';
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

  const toggleCheck = (index: number) =>
    setTicked((prev) => prev.map((v, i) => (i === index ? !v : v)));

  const done = ticked.filter(Boolean).length;
  const verdictText = verdict(done, checks.length)[lang];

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

  return (
    <div className="min-h-screen bg-site-base text-site-text">
      <Navigation />
      <main lang={lang} className="pt-28 pb-20">
        <div className="max-w-4xl mx-auto px-5 sm:px-8">
          {/* Hero */}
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

          {/* Emergency */}
          <section
            aria-labelledby="emergency-title"
            className="mb-14 rounded-lg border border-site-high/40 bg-site-raised p-6 sm:p-8"
          >
            <div className="flex items-center gap-3 mb-5">
              <AlertTriangle className="w-6 h-6 text-site-high shrink-0" aria-hidden="true" />
              <h2 id="emergency-title" className="font-head font-semibold text-xl sm:text-2xl">
                {ui.emergencyTitle[lang]}
              </h2>
            </div>
            <ol className="space-y-4">
              {emergencySteps.map((step, i) => (
                <li key={step.text.en} className="flex gap-4">
                  <span aria-hidden="true" className="font-mono text-site-high shrink-0 w-6 pt-0.5">
                    {i + 1}.
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="font-text text-site-text leading-relaxed">{step.text[lang]}</p>
                    {step.action && (
                      <a
                        href={step.action.href}
                        className="inline-flex items-center gap-2 mt-3 min-h-11 px-4 rounded border border-site-accent/50 font-head text-sm font-semibold text-site-accent hover:bg-site-accent hover:text-site-base transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent"
                      >
                        {step.action.label[lang]} {step.action.value}
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-3 mt-6 pt-6 border-t border-site-rule">
              <a
                href="sms:333"
                className="inline-flex items-center min-h-11 px-4 rounded border border-site-rule font-head text-sm font-semibold text-site-text hover:border-site-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent"
              >
                {ui.textTo[lang]} 333
              </a>
              <a
                href="https://wa.me/254709570000"
                rel="noopener noreferrer"
                target="_blank"
                className="inline-flex items-center min-h-11 px-4 rounded border border-site-rule font-head text-sm font-semibold text-site-text hover:border-site-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent"
              >
                DCI {ui.whatsapp[lang]} 0709 570 000
              </a>
            </div>
          </section>

          {/* Topics */}
          <section aria-labelledby="guide-title" className="mb-14">
            <h2 id="guide-title" className="font-head font-semibold text-2xl">
              {ui.guideTitle[lang]}
            </h2>
            <p className="font-text text-site-muted mt-2 mb-6">{ui.guideHint[lang]}</p>
            <ul className="space-y-3">
              {topics.map((topic) => {
                const open = openId === topic.id;
                return (
                  <li key={topic.id} className="rounded-lg border border-site-rule bg-site-raised">
                    <h3>
                      <button
                        type="button"
                        onClick={() => setOpenId(open ? null : topic.id)}
                        aria-expanded={open}
                        aria-controls={`topic-${topic.id}`}
                        className="w-full flex items-center gap-4 text-left p-5 min-h-16 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent"
                      >
                        <span className="text-site-accent shrink-0" aria-hidden="true">
                          {topic.icon}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block font-head font-semibold text-lg">
                            {topic.title[lang]}
                          </span>
                          <span className="block font-text text-site-muted text-[15px] mt-0.5">
                            {topic.rule[lang]}
                          </span>
                        </span>
                        <ChevronDown
                          aria-hidden="true"
                          className={`w-5 h-5 text-site-muted shrink-0 transition-transform ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </h3>
                    {open && (
                      <ul
                        id={`topic-${topic.id}`}
                        className="px-5 pb-5 pl-14 space-y-3 font-text text-site-text leading-relaxed"
                      >
                        {topic.tips[lang].map((tip) => (
                          <li key={tip} className="flex gap-3">
                            <Check
                              className="w-4 h-4 text-site-accent shrink-0 mt-1.5"
                              aria-hidden="true"
                            />
                            <span>{tip}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Checklist */}
          <section aria-labelledby="check-title" className="mb-14">
            <h2 id="check-title" className="font-head font-semibold text-2xl">
              {ui.checkTitle[lang]}
            </h2>
            <p className="font-text text-site-muted mt-2 mb-6">{ui.checkHint[lang]}</p>

            <div className="rounded-lg border border-site-accent/25 bg-site-raised p-6 sm:p-8">
              <ul className="space-y-2">
                {checks.map((item, i) => (
                  <li key={item.en}>
                    <label className="flex items-start gap-4 min-h-12 py-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ticked[i]}
                        onChange={() => toggleCheck(i)}
                        className="mt-1 w-5 h-5 shrink-0 accent-[#00d4ff]"
                      />
                      <span className="font-text text-site-text leading-relaxed">{item[lang]}</span>
                    </label>
                  </li>
                ))}
              </ul>

              <div className="mt-6 pt-6 border-t border-site-rule" aria-live="polite">
                <div className="flex items-center gap-4">
                  <p className="font-mono text-sm text-site-accent shrink-0">
                    {done} / {checks.length}
                  </p>
                  <div className="flex gap-1.5 flex-1" aria-hidden="true">
                    {checks.map((item, i) => (
                      <span
                        key={item.en}
                        className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${
                          ticked[i] ? 'bg-site-accent' : 'bg-site-rule'
                        }`}
                      />
                    ))}
                  </div>
                </div>
                <p className="font-head font-semibold text-lg mt-4">{verdictText}</p>
                {done > 0 && (
                  <button
                    type="button"
                    onClick={() => setTicked(checks.map(() => false))}
                    className="inline-flex items-center gap-2 mt-3 min-h-11 font-head text-sm text-site-muted hover:text-site-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent rounded"
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    {ui.reset[lang]}
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* CTA */}
          <section className="rounded-lg border border-site-rule bg-site-raised p-6 sm:p-8 mb-10">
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
                to="/self-check"
                className="font-head text-sm text-site-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-site-accent rounded"
              >
                {ui.selfCheck[lang]}
              </Link>
            </div>
          </section>

          <p className="font-text text-sm text-site-muted leading-relaxed">{ui.note[lang]}</p>
        </div>
      </main>
      <Footer />
    </div>
  );
}

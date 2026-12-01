// ── DeepCrated Privacy Policy: the one file to edit ───────────────────────
// All policy text lives here. app/privacy/page.tsx only renders it.
//
// Markup inside any string:
//   [CONFIRM: ...]   renders as a highlighted marker so an unconfirmed fact
//                    cannot ship unnoticed. Remove the marker once confirmed.
//   [text](https://...)   renders as a link. https URLs only.
//   {contactEmail}, {companyName}, {mailingAddress}   filled from POLICY_CONFIG.
//
// Do NOT set policyReviewed = true until the owner has reviewed this policy.

export const POLICY_CONFIG = {
  lastUpdated: '2026-12-01',
  companyName: 'Benson Global Holdings LLC',
  contactEmail: 'privacy@deepcrated.com',
  mailingAddress: '14864 Fishtrap Rd Aubrey, TX 76227',
  policyReviewed: false
}

// No AI feature is built and the AI provider is still a blank, so the live
// policy must not describe one. While this is false, every AI passage below is left
// out of the page (summary, 2.10, how we use information, who we share with,
// your choices, retention, where data is stored). The wording is kept for
// later, with its blanks still open. Before setting this to true, fill every
// [CONFIRM: ...] in the AI passages and re-check them against the real
// implementation and the provider's current terms. Note that the AI retention
// bullet says "up to 30 days" while 2.10 leaves the provider's period blank.
// Not gated, by owner decision (2026-12-01): the standalone promise "We do not
// use your data to train AI models" in How we use information.
export const showAiFeaturesSection: boolean = false

// Spread into a list (or joined into a sentence) to gate AI passages.
function ai<T>(...items: T[]): T[] {
  return showAiFeaturesSection ? items : []
}

// TODO(legal): Terms of Service still need to be written. Nothing in this
// policy or the site claims a Terms page exists.

export type Block =
  | { type: 'p'; text: string }
  | { type: 'ul'; items: string[] }

export interface Section {
  id: string
  title: string
  blocks: Block[]
}

export const SUMMARY: string[] = [
  'The DeepCrated desktop app is local-first. Your music files and library stay on your own devices unless you choose to use cloud features.',
  'Signing in is optional. You only need an account for the mobile app and cloud features.',
  showAiFeaturesSection
    ? 'Three kinds of settings in the desktop app can send data off your device, and all are your choice: "Identify tracks online", "Contribute anonymous stats" and AI features. All are off by default.'
    : 'Two kinds of settings in the desktop app can send data off your device, and both are your choice: "Identify tracks online" and "Contribute anonymous stats". Both are off by default.',
  ...ai(
    'AI features are optional and off by default. They run in the cloud, not on your device. If you turn one on, the data it needs, which can include track details, crates, listening and set history and audio files, is sent to our AI provider to process your request. We do not use your data to train AI models.'
  ),
  'If you subscribe to a cloud plan, we store your library details and, if you use cloud audio storage, copies of your audio files, so you can sync from anywhere and listen on mobile.',
  'We do not sell your personal information and we do not share it for cross-context advertising.'
]

export const SECTIONS: Section[] = [
  {
    id: 'who-we-are',
    title: 'Who we are',
    blocks: [
      {
        type: 'p',
        text: 'DeepCrated is operated by {companyName}, based in Texas, USA. Contact: {contactEmail}, {mailingAddress}. In this policy, "we" means DeepCrated.'
      }
    ]
  },
  {
    id: 'information-we-collect',
    title: 'Information we collect',
    blocks: [
      {
        type: 'p',
        text: '2.1 Account information. If you create an account: your email address, a password (stored only as a secure hash by our authentication provider), and, if you sign in with Google, the name, email and profile photo Google shares with us. We also keep your plan and subscription status.'
      },
      {
        type: 'p',
        text: '2.2 Payment information. Payments are handled by Stripe. We do not see or store your full card number. We receive a Stripe customer ID, subscription ID, plan, status and billing period. Stripe\'s hosted checkout and billing portal pages may set their own cookies.'
      },
      {
        type: 'p',
        // TODO(legal): restore a description of app update checks once the
        // desktop updater is configured (its publish URL is still a placeholder).
        text: '2.3 The desktop app. Your music files, library database, tags, crates and settings live on your computer. We do not receive them unless you use cloud features. Local wifi sync does not send them to us.'
      },
      {
        type: 'p',
        text: '2.4 Optional: Identify tracks online. If you turn this on (Settings > Privacy), the app sends a short audio fingerprint, the track length and your IP address to AcoustID and, for matched tracks, a recording ID to MusicBrainz, to look up a public recording ID. It never sends file names, file paths or your account, and never changes your files. Matches already found stay on your computer after you turn it off. It is off by default.'
      },
      {
        type: 'p',
        text: '2.5 Optional: Contribute anonymous stats. If you turn this on (Settings > Privacy), the app sends anonymous usage events to our database. Only a fixed list of events can be sent: session start (with a library-size range), crate created, track added to a crate, track tagged, and track played. Each event carries an anonymous install ID, a timestamp rounded to the hour, the app version, and, on track events, an identifier for the track derived from the recording (such as a standard recording code or an audio fingerprint ID). It never includes file names, file paths, folder names, anything you type, or your account. Tracks and crates you mark private are never included. Turning the setting off stops collection, clears what is queued on your device and discards the install ID. It is off by default. Retention: up to 60 days.'
      },
      // TODO(legal): local wifi sync and cloud sync are not finished. Re-check
      // both 2.6 paragraphs against the released apps before launch.
      {
        type: 'p',
        text: '2.6 Mobile app and local wifi sync (free). You need a free account to use the mobile app. Local wifi sync moves your library\'s track details, tags and crates, and the edits you make, directly between your phone and your computer over your own network. This data does not pass through our servers, and no paid plan is needed. File paths and audio files are not sent this way. To pair, you scan a code with your phone\'s camera or type it in. Each device stores an identifier for the other and the details needed to connect, and your computer makes itself discoverable on your local network.'
      },
      {
        type: 'p',
        text: 'Cloud sync and cloud audio storage (paid plans). We store your library\'s track details (title, artist, tags, BPM, key, notes and similar metadata) and crates. If you use cloud audio storage, we also store copies of your audio files and smaller listening versions for the mobile app, in Backblaze B2 storage.'
      },
      {
        type: 'p',
        text: '2.7 Signing in to the apps. When you sign in to the desktop or mobile app from our website, we create a one-time key that lasts about a minute. We store only a hashed copy of it, and it can be used once.'
      },
      {
        type: 'p',
        text: '2.8 Website. When you visit deepcrated.com, our hosting provider and servers may log your IP address, browser type, device information and pages requested, for security, site operation and troubleshooting. We use Vercel Web Analytics to understand website traffic, visitor behavior and usage patterns, such as page views and referral sources. It does not use cookies. Instead, it identifies visitors with an anonymized hash generated from the request, which resets automatically every 24 hours, so visitors are not tracked across different days or across other websites. We use Vercel Speed Insights to measure real-user performance data (such as page-loading speed and responsiveness) from real-world device sessions on our website. If you sign in to the website, we set cookies that keep you signed in. We do not use advertising cookies.'
      },
      // TODO(legal): wording for the newsletter and the double opt-in waitlist,
      // approved by the owner 2026-12-01 as part of this still unreviewed
      // policy. Update POLICY_CONFIG.lastUpdated if it ships on a later date.
      {
        type: 'p',
        text: '2.9 Newsletter and cloud waitlist. If you sign up for our newsletter or the cloud waitlist, we collect your email address and which form you used. For the waitlist, we also collect what kind of DJ you are and what you DJ with, if you choose to say. You must tick a consent box. You are not subscribed until you open the link we email you and confirm; the link expires after 24 hours. Waitlist members who joined before we used confirmation emails were carried over without one. We record the wording you agreed to, its version, and when you signed up, confirmed or unsubscribed. To limit abuse, we store keyed hashes of your IP address and email address for up to 31 days, and our servers hold IP addresses in memory while applying limits. Loops, our email provider, receives your email address to send the confirmation. After you confirm, it also receives the lists and interests you joined, where you signed up and, if you gave it, your DJ software. Your DJ type stays in our own database. If you unsubscribe, or email to you bounces or is reported as spam, we keep a record so we do not email you again.'
      },
      // TODO(legal): DRAFT wording for owner review. AI features are planned
      // but not built yet, so this section describes the intended design.
      // Re-check every statement (data sent, no-training, retention, provider)
      // against the real implementation and the provider's current terms
      // before this section is published. Remove this section if no AI
      // feature ships at launch. Hidden while showAiFeaturesSection is false.
      ...ai<Block>(
        {
          type: 'p',
          text: '2.10 Optional: AI features. AI features are off by default and you turn each one on separately. Unlike the rest of the desktop app, they are processed in the cloud, which means the data a feature needs leaves your computer when you use it. Depending on the feature, that data can include track details (title, artist, tags, BPM, key, notes), your crates, your listening and set history, and audio files. We tell you in the app, before you turn a feature on, what it will send. We send only what the feature needs to answer your request. The data goes to our AI provider ([CONFIRM: AI provider name]), which processes it on our behalf. We do not use your data to train AI models, and our agreement with the provider does not allow it to train on your data. [CONFIRM: verify against the provider\'s current API terms] We do not keep your audio files, track details or history after a request is complete, other than results you choose to save to your library. The provider may keep requests for a short period for security and abuse monitoring. [CONFIRM: provider retention period] Turning a feature off stops any further data being sent. Results you saved stay in your library until you delete them.'
        }
      )
    ]
  },
  {
    id: 'synced-music-identifiers',
    title: 'Music identifiers that sync with your account',
    blocks: [
      // TODO(legal): DRAFT wording for owner review. The cloud sync schema for
      // these identifiers is not built yet, so everything here describes the
      // planned design. Re-check each statement against the real tables and
      // RLS policies before this section is published.
      {
        type: 'p',
        text: 'When cloud sync is on, these identifiers sync with your account for each track:'
      },
      {
        type: 'ul',
        items: [
          'The ISRC (a standard recording code), if the track has one.',
          'The MusicBrainz recording ID.',
          'Where each ID came from: the file\'s own tags, or an online lookup.',
          'A per-account keyed hash of the track\'s audio fingerprint. We sync this hash, not the raw fingerprint.'
        ]
      },
      {
        type: 'p',
        text: 'ISRC and MusicBrainz recording IDs are public identifiers. A large enough set of them could single out a particular library.'
      },
      {
        type: 'p',
        text: 'Nothing is shared between users. Each user can read only their own rows.'
      }
    ]
  },
  {
    id: 'how-we-use-information',
    title: 'How we use information',
    blocks: [
      {
        type: 'p',
        text: [
          'To provide the app, accounts, sync and mobile; to process payments and manage subscriptions; to keep the service secure and prevent abuse; to send service messages (receipts, payment problems, plan changes, deletion warnings); to send the newsletter, waitlist updates and launch news if you signed up and confirmed, which you can leave at any time; to fix bugs and improve features; and to meet legal obligations.',
          ...ai('If you turn on an AI feature, we also use the data it needs to process your request with that feature. AI features are optional and off by default, and we use your data only to provide the feature you asked for.'),
          'We do not use your music files for advertising. We do not use your data to train AI models.'
        ].join(' ')
      }
    ]
  },
  {
    id: 'who-we-share-with',
    title: 'Who we share with',
    blocks: [
      {
        type: 'p',
        text: 'We share information only with service providers that help us run DeepCrated, and only as needed:'
      },
      {
        type: 'ul',
        items: [
          'Supabase: accounts, authentication and database. Hosted in [CONFIRM: Supabase storage region].',
          'Stripe: payments and subscriptions.',
          'Backblaze: storage of cloud library files (B2).',
          'Vercel: website hosting, Web Analytics and Speed Insights.',
          'Loops: newsletter, waitlist and confirmation emails. It receives your email address and, after you confirm, the lists and interests you joined, where you signed up and, if you gave it, your DJ software.',
          'Google: only if you choose Sign in with Google.',
          ...ai(
            '[CONFIRM: AI provider name]: only if you turn on an AI feature. It processes the data that feature needs, on our behalf and under our instructions, and may not use it to train models.'
          ),
          'AcoustID and MusicBrainz: only if you turn on "Identify tracks online".'
        ]
      },
      {
        type: 'p',
        text: 'We may also disclose information if required by law or to protect rights and safety. If DeepCrated is ever sold or merged, your information may transfer to the new owner. We will notify you by email or in the app before it does, and tell you about any choices you have. We do not sell your personal information or share it for cross-context behavioral advertising, and we have not done so in the past 12 months. The service providers listed above process data only on our behalf and may not use it for their own purposes.'
      }
    ]
  },
  {
    id: 'your-choices',
    title: 'Your choices',
    blocks: [
      {
        type: 'ul',
        items: [
          'Use the desktop app without an account.',
          'Turn "Identify tracks online" and "Contribute anonymous stats" on or off at any time in Settings > Privacy.',
          ...ai(
            'Turn each AI feature on or off at any time. They are all off until you choose otherwise, and nothing is sent to our AI provider while a feature is off.'
          ),
          'Sign out at any time, which removes the saved session from your device.',
          'Remove tracks from the cloud. They are permanently deleted from our storage 14 days after you delete them.',
          'Cancel your subscription at any time from your account.',
          'Unsubscribe from emails using the link in any email.'
        ]
      }
    ]
  },
  {
    id: 'how-long-we-keep-information',
    title: 'How long we keep information',
    blocks: [
      // TODO(legal): DRAFT retention periods (14 / 60 / 60 days) for owner
      // review. The cloud retention pipeline described below (read-only
      // period, deletion) is NOT built yet. Keep this text only
      // while it is the plan, and re-check it before launch.
      {
        type: 'ul',
        items: [
          'Account and subscription records: while your account exists, and as needed afterwards for tax, accounting and legal reasons.',
          'Tracks you delete: removed from the cloud after 14 days.',
          'After you cancel: your files stay in the cloud, read-only, for 60 days, then are permanently deleted.',
          'Deleted accounts: removed after 60 days. You can ask us to delete your account and data immediately.',
          'Information you delete in the app or ask us to delete: removed from active systems promptly, and from backups within [CONFIRM: backup retention].',
          ...ai(
            'AI feature requests: not kept by us once the request is complete, apart from results you save. Our AI provider may keep them briefly for security and abuse monitoring, for up to 30 days.'
          ),
          'Server logs: kept for [CONFIRM: server log retention].',
          'Newsletter and waitlist sign-ups you never confirm: deleted once 30 days have passed since your last sign-up request. The cleanup runs daily. If your address is already confirmed or unsubscribed, we keep its record.',
          'Abuse-limit records (keyed hashes of IP and email addresses): deleted once 30 days old by the daily cleanup, so kept for up to 31 days.',
          'If you unsubscribe, or email to you bounces or is reported as spam: we keep your email address, consent history, any DJ details you gave and the unsubscribe or block record.',
          'Original waitlist records from before confirmation emails: kept, with no automatic deletion.',
          'Anonymous stats: kept for up to 60 days.'
        ]
      }
    ]
  },
  {
    id: 'security',
    title: 'Security',
    blocks: [
      {
        type: 'p',
        text: 'We use encryption in transit, access rules that limit each account to its own data, and secure storage for sign-in sessions on your device. No system is perfectly secure, so we cannot guarantee absolute security. Tell us right away if you think your account is compromised.'
      }
    ]
  },
  {
    id: 'where-data-is-stored',
    title: 'Where data is stored',
    blocks: [
      // Regions are deliberately blank until the owner confirms each one with
      // the provider. Earlier drafts named AWS us-east-1 (Supabase) and the
      // United States (Loops, per loops.so/subprocessors on 2026-11-22).
      {
        type: 'p',
        text: [
          'Where our service providers store or process data: Supabase (database and authentication): [CONFIRM: Supabase storage region]. Vercel (website hosting): [CONFIRM: Vercel region]. Backblaze B2 (cloud library files): [CONFIRM: Backblaze B2 region]. Loops (email): [CONFIRM: Loops region]; its sub-processors are listed at [loops.so/subprocessors](https://loops.so/subprocessors). Stripe (payments): [CONFIRM: Stripe region].',
          ...ai('AI provider: [CONFIRM: AI provider region].'),
          'If you use DeepCrated from outside the US, your information will be transferred to and processed in the US. [CONFIRM: transfer statement, once the regions above are confirmed]'
        ].join(' ')
      }
    ]
  },
  {
    id: 'your-rights',
    title: 'Your rights',
    blocks: [
      {
        type: 'p',
        text: 'You can ask us to give you a copy of your personal information, correct it, delete it, or stop using it for a purpose you object to. We offer these choices to everyone, wherever you live. Email {contactEmail}. We will respond within 45 days. We may need to verify your identity first. If you are unhappy with our answer you can appeal by replying to us, and you may also contact your state attorney general or local data protection authority. [CONFIRM: TODO(legal): add jurisdiction-specific sections (California, Texas, EU/UK) after legal review]'
      }
    ]
  },
  {
    id: 'children',
    title: 'Children',
    blocks: [
      {
        type: 'p',
        text: 'DeepCrated is not for children under 13, and we do not knowingly collect their personal information. If you believe a child has given us information, contact us and we will delete it.'
      }
    ]
  },
  {
    id: 'third-party-links',
    title: 'Third-party links',
    blocks: [
      {
        type: 'p',
        text: 'The app and website may link to music stores and other sites. Their privacy practices are their own.'
      }
    ]
  },
  {
    id: 'changes',
    title: 'Changes',
    blocks: [
      {
        type: 'p',
        text: 'We will post changes here and update the date above. For significant changes we will notify account holders by email or in the app.'
      }
    ]
  },
  {
    id: 'contact',
    title: 'Contact',
    blocks: [{ type: 'p', text: '{contactEmail} · {mailingAddress}' }]
  }
]
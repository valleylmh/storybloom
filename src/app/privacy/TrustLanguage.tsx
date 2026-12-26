"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import AnalyticsPrivacyControls from "@/components/analytics/AnalyticsPrivacyControls";
import styles from "./TrustDocument.module.css";

const privacy = [
  ["scope", "What this covers", "You can create books without signing in. This guide covers this browser, your private account, online generation and links you choose to publish. Signing in does not grant permission to upload a family photo or record a voice."],
  ["data", "What we process", "Your story idea, nickname, age range, language, art style and optional details help create the text, illustrations and narration. Books, reading progress, favorites, moments and preferences help you continue where you left off. Account details support sign-in and sync. Support messages and confirmed email subscriptions serve those requests."],
  ["storage", "Device and account", "Guest records live in this browser. Clearing site data, changing devices or using private browsing can make them unavailable. Export important records first. Signed-in records can sync to your private account and remain cached on a device. Check the sync state before clearing anything. Signing out does not delete either copy."],
  ["ai", "Online generation", "StoryBloom servers and configured text services process submitted ideas. Image services receive scene descriptions and may receive authorized character references. Providers can change during failover. Moment photos stay out of story prompts. With separate permission, Xiaomi MiMo processes a selected family recording and page text for video narration. Older Bailian recordings need new authorization for MiMo. Use nicknames and leave out identifying details."],
  ["analytics", "Analytics, abuse prevention and support", "Public pages such as the home page, library and Skill guide use cookieless A7s analytics by default. We measure visits, referrals, scroll depth, outbound clicks and feature use. The script does not save a cross-day visitor ID. Page URLs omit fragments and business parameters, retaining campaign fields and ad click flags. Account pages, sign-in, reading history, personal books, family records and share links are excluded from visit tracking. A random per-attempt number connects creation clicks to completed books. The device temporarily matches tasks and books to avoid double counting. Names, task and story IDs, story text, photos and recordings stay out of analytics. Session replay is disabled. Turning analytics off does not affect any feature."],
  ["sharing", "Anyone with the link can read", "Public links include the title, nickname, text and illustrations. Links have no automatic expiry or sign-in requirement. Search exclusion cannot prevent forwarding. Keep the original browser for a guest deletion key. Clearing site data can lose this key without taking the link down. Account shares can be removed with cloud records. Copies people saved or forwarded cannot be recalled."],
  ["providers", "Services involved", "Depending on deployment, Supabase handles sign-in, records and files. Configured AI providers handle text, art and speech. MiMo handles authorized narration and Bailian may handle standard narration and legacy voice removal. Upstash and Cloudflare Turnstile help limit abuse. Free creation may use IP and a hashed browser identifier derived from a random ID, browser, language, screen, color depth, time zone and CPU concurrency. Tawk.to loads when you open support. Resend delivers confirmed subscriptions."],
  ["controls", "Export and deletion", "Guest exports are prepared locally as ZIP files. Retention settings let you review expired records before confirming deletion. In Settings you can export accessible account records and files or remove a child profile or all cloud records. Clear local books, moments, cached photos and credentials separately. These controls are free. External voice cleanup can take time. Third-party security logs and copies held by recipients may remain."],
];
const family = [
  ["roles", "Parents and guardians", "An adult should manage the account, review each submission and decide what to keep or share. Ask permission from everyone included. Use a nickname and an age range instead of a full identity."],
  ["flows", "Five separate choices", "Local storage, private account sync, online generation, family character references and public sharing have different audiences. Saving a book locally does not make generation offline. Signing in does not publish a link or start recording."],
  ["photos", "Moment and character photos", "Moment photos are for family review. They do not enter the generation prompt. Confirm guardian permission on the original device before syncing photo records from Moments or My Books. Character photos use a separate, authorized private upload. If you choose the character, an image provider may process the photo or a cartoon reference. Crop out bystanders, IDs, school badges, addresses, medical details and intimate scenes."],
  ["voice", "Voice and narration", "Ordinary read-aloud is separate from family voice cloning. Record 10–60 seconds only with the speaker’s or guardian’s permission. The sample is stored privately. When you choose that narrator for a video, Xiaomi MiMo receives the sample and each page’s text. Deleting a voice removes its binding and managed sample. External cleanup may take longer."],
  ["cloud", "Sync across devices", "Check which account is signed in and whether sync has completed. Local files and private account copies are separate. Export before changing devices. Signing out does not remove either copy. Clear local data and delete cloud records separately."],
  ["sharing", "Before publishing", "Anyone with a share link can read, copy and forward the book without signing in. Links do not expire automatically. A guest deletion key stays in the original browser. Deleting the link cannot remove screenshots or downloads."],
  ["limits", "Boundaries", "Children’s stories should not become behavioral profiles. A7s measures public visits by default. Family, account and personal reading pages are excluded. Creation counts use a random number for each attempt and omit story content. Keep photos, voices and private details out of public links unless you have explicit permission."],
  ["checklist", "Review together", "Check names, backgrounds, school details, routines and health information. Confirm who can see each copy, review generated content with a parent, and keep a backup before clearing this browser."],
];

export default function TrustLanguage({ children, child = false }: { children: ReactNode; child?: boolean }) {
  const { isEn } = useLocale();
  useEffect(() => {
    const anchor = location.hash.slice(1);
    if (!anchor) return;
    const frame = requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [isEn]);
  if (!isEn) return children;
  const sections = child ? family : privacy;
  return <main className={styles.page} lang="en">
    <nav className={styles.topbar}>
      <Link className={styles.brand} href="/en">StoryBloom</Link>
      <Link className={styles.backLink} href={child ? "/privacy" : "/child-family-data"}>{child ? "Privacy & data" : "Children & family data"} →</Link>
    </nav>
    <header className={styles.hero}><p className={styles.eyebrow}>STORYBLOOM</p>
      <h1>{child ? "Children and family data" : "Privacy and data"}</h1>
      <p className={styles.lead}>{child ? "A guide for parents and guardians" : "Where information goes and how to manage it"}</p>
    </header>
    <div className={styles.layout}>
      <nav className={styles.toc} aria-label="Contents">{sections.map(([id,title]) => <a key={id} href={`#${id}`}>{title}</a>)}</nav>
      <div className={styles.content}>
        {sections.map(([id,title,body]) => <section key={id} className={styles.section} id={id}>
          <h2>{title}</h2><p>{body}</p>
          {id === "limits" && <Link href="/privacy#analytics-controls">Manage analytics for this browser</Link>}
          {id === "analytics" && <div id="analytics-controls" className={styles.callout}><AnalyticsPrivacyControls /></div>}
        </section>)}
        <div className={styles.actions}><Link href="/me" className={styles.primaryAction}>My moments</Link><Link className={styles.secondaryAction} href="/me/settings">Manage account data</Link></div>
      </div>
    </div>
  </main>;
}

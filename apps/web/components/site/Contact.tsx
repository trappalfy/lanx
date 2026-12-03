import { site } from '@/lib/site';

/** Where people write to Lanx. The X account is the only contact. */
export function Contact() {
  if (!site.xUrl) return <>Lanx on X (the link appears here when the account is public)</>;
  return (
    <a href={site.xUrl} target="_blank" rel="noreferrer">
      Lanx on X
    </a>
  );
}

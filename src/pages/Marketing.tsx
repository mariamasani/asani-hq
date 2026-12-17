import { useSub } from '../nav';
import { PageHead, SectionOverview } from '../ui';
import ContentStudio from './ContentStudio';
import EmailSms from './EmailSms';
import Creators from './Creators';
import Library from './Library';
import { CampaignsHome } from './Campaigns';

export default function Marketing() {
  const sub = useSub('marketing');
  if (!sub) return <SectionOverview section="marketing" title="Brand & Marketing" />;
  const tab = sub.key;
  return <>
    {tab !== 'content' && tab !== 'campaigns' && <PageHead title={sub.label} />}
    {tab === 'library' && <Library />}
    {tab === 'content' && <ContentStudio />}
    {tab === 'campaigns' && <CampaignsHome />}
    {tab === 'email' && <EmailSms />}
    {tab === 'creators' && <Creators />}
  </>;
}


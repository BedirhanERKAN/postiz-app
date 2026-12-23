import LaunchPreview from '@gitroom/frontend/components/harness724/launch-preview';
export const dynamic = 'force-dynamic';
import { LaunchesComponent } from '@gitroom/frontend/components/launches/launches.component';
import { Metadata } from 'next';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
export const metadata: Metadata = {
  title: `${isGeneralServerSide() ? 'Postiz Calendar' : 'Gitroom Launches'}`,
  description: '',
};
export default async function Index() {
  if(process.env.PZ724_LAUNCHES==='preview' && process.env.POSTIZ_HARNESS724_MODE==='cloud')return <LaunchPreview/>;
  return <LaunchesComponent />;
}

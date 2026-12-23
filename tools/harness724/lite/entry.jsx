// What the Next page does around the component: it asks the backend for the connected Chrome profiles.
import { createRoot } from 'react-dom/client';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { InventoryComponent } from '@gitroom/frontend/components/harness724/inventory.component';

function Panel() {
  const request = useFetch();
  const { data, error } = useSWR('/harness724', async path => {
    const response = await request(path);
    if (!response.ok) throw new Error('Harness 724 unavailable');
    return response.json();
  }, { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false });
  if (error) return <p role="alert">Harness 724 is unavailable for this workspace.</p>;
  if (!data) return <p>Loading…</p>;
  return <InventoryComponent profiles={data.profiles} />;
}

createRoot(document.getElementById('root')).render(<Panel />);

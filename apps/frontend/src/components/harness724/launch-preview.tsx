'use client';
import {useEffect,useState} from 'react'
import {useFetch} from '@gitroom/helpers/utils/custom.fetch'
import {CloudPreviewComponent,type CloudChannel} from './inventory.component'
export default function LaunchPreview(){
 const request=useFetch()
 const [channels,set]=useState<CloudChannel[]>()
 const [error,fail]=useState(false)
 useEffect(()=>{let live=true;void request('/harness724').then(async res=>{
 if(!res.ok)throw Error()
 const x=await res.json()
 if(x.mode!=='cloud'||!Array.isArray(x.channels))throw Error()
 if(live)set(x.channels)
 }).catch(()=>{if(live)fail(true)})
 return ()=>{live=false}
 },[])
 return <section className="flex flex-col gap-3 p-4" aria-label="Instagram">
 {error?'Instagram bağlantısı doğrulanamadı.':channels?<CloudPreviewComponent channels={channels} test={false} launch/>:'Instagram kanalları yükleniyor…'}
 </section>
}

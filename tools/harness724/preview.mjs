import {draft} from './bridge.mjs';
import {readFileSync} from 'node:fs';
export async function preview(prisma,route){
 const job=await draft(prisma,route);
 return {key:job.key,status:'OFFLINE_ONLY',platform:job.platform,mediaCount:job.media.length,textLength:job.text.length,profile:job.profile};
}
if(import.meta.main){
 const {PrismaClient}=await import('@prisma/client');
 const prisma=new PrismaClient();
 try{console.log(JSON.stringify(await preview(prisma,JSON.parse(readFileSync(0,'utf8')))))}
 catch{console.error('Preview unavailable. Check authorized mapping, database and draft.');process.exitCode=1}
 finally{await prisma.$disconnect()}
}

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(root,'.env')); } catch {}
const hits=new Map();
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));}
function parts(content){return (Array.isArray(content)?content:[content]).map(p=>{if(typeof p==='string')return {text:p};if(p.type==='input_text'||p.type==='output_text')return {text:p.text};if(p.type==='input_image'){const m=/^data:([^;]+);base64,(.+)$/s.exec(p.image_url);if(m)return {inlineData:{mimeType:m[1],data:m[2]}};}throw Error('Unsupported attachment format.');});}
http.createServer(async(req,res)=>{try{
if(req.url==='/api/chat'&&req.method==='POST'){
const key=process.env.GEMINI_API_KEY;if(!key)return json(res,503,{error:'Gemini API key is not configured.'});
const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',').pop().trim();const now=Date.now();for(const [k,v] of hits)if(now-v.start>60000)hits.delete(k);const h=hits.get(ip)||{start:now,count:0};if(++h.count>5)return json(res,429,{error:'Please wait a minute before sending another message.'});hits.set(ip,h);
let chunks=[],size=0;for await(const c of req){size+=c.length;if(size>18e6)return json(res,413,{error:'Request too large.'});chunks.push(c)}
const {messages,mode}=JSON.parse(Buffer.concat(chunks));if(!Array.isArray(messages)||!messages.length)throw Error('No messages provided.');
const fast=mode==='Instant'||mode==='Auto';
const model='gemini-3.1-flash-lite';
const body={systemInstruction:{parts:[{text:'You are KEYRA, created by trgrynfilms and powered by Google Gemini, an editing assistant specializing in After Effects, Vegas Pro and FL Studio. Give concise practical answers in the user language. Distinguish guesses from verified facts. Never invent plugin settings or claim to analyze unavailable media or browse the web. '+(mode==='Deep Think'||mode==='Think'?'Carefully verify your reasoning before answering.':'')}]},contents:messages.filter(m=>['user','assistant'].includes(m.role)).slice(-12).map(m=>({role:m.role==='assistant'?'model':'user',parts:parts(m.content)})),generationConfig:{maxOutputTokens:fast?768:4096,thinkingConfig:{thinkingLevel:fast?'MINIMAL':mode==='Deep Think'?'HIGH':'LOW'}}};
const streaming=req.headers.accept==='application/x-ndjson';
const upstream=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+(streaming?':streamGenerateContent?alt=sse':':generateContent'),{method:'POST',headers:{'x-goog-api-key':key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
if(streaming&&upstream.ok){res.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-cache','X-Accel-Buffering':'no'});let pending='';const decoder=new TextDecoder();try{for await(const chunk of upstream.body){pending+=decoder.decode(chunk,{stream:true});let lines=pending.split(/\r?\n/);pending=lines.pop();for(const line of lines){if(!line.startsWith('data:'))continue;const event=JSON.parse(line.slice(5));for(const part of event.candidates?.[0]?.content?.parts||[]){if(part.text&&!part.thought)res.write(JSON.stringify({delta:part.text})+'\n');}}}res.end(JSON.stringify({done:true})+'\n');}catch{res.end(JSON.stringify({error:'Stream interrupted. Please retry.'})+'\n');}return;}
const data=await upstream.json();if(!upstream.ok){console.error('Gemini status',upstream.status);return json(res,upstream.status===429?429:502,{error:upstream.status===429?'Free Gemini quota reached. Please try again later.':`Gemini request failed (${upstream.status}). Check the API key and model access.`});}
const answer=data.candidates?.[0]?.content?.parts?.filter(p=>!p.thought&&p.text).map(p=>p.text).join('\n');if(!answer)throw Error('No text returned by Gemini.');return json(res,200,{answer});}
if(['/extras.js','/extras.css'].includes(req.url)){res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript':'text/css');return res.end(fs.readFileSync(path.join(root,'public',req.url.slice(1))));}
const file=req.url==='/logo.png'?'logo.png':req.url==='/convert.html'?'convert.html':'index.html';res.setHeader('Content-Type',file.endsWith('png')?'image/png':'text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(fs.readFileSync(path.join(root,'public',file)));
}catch(e){json(res,400,{error:e.message});}}).listen(Number(process.env.PORT)||3000,'0.0.0.0',()=>console.log('KEYRA ready'));

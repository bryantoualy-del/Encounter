import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import WebSocket from 'ws';

const root=fileURLToPath(new URL('../',import.meta.url));
const key='v12-local-browser-test-key-123456';
process.env.RPG_CONNECT_GM_KEY=key;
process.env.PORT='0';
const bus=await import(process.env.RPG_V12_BUS||'../../RPG-Connect/rpg-connect-server.js');
if(!bus.server.listening)await new Promise(r=>bus.server.once('listening',r));
const endpoint='ws://127.0.0.1:'+bus.server.address().port;
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml'};
const http=createServer(async(req,res)=>{
 try{
  const path=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);
  if(!path.startsWith(resolve(root)+sep))throw Error('Path outside app');
  const bytes=await readFile(path);
  res.setHeader('content-type',types[extname(path)]||'application/octet-stream');
  res.end(bytes);
 }catch{res.writeHead(404).end();}
});
await new Promise(r=>http.listen(0,'127.0.0.1',r));
const room='V12BROWSER',characterId='foof-houn';
let browser,player;
try{
 browser=await chromium.launch({executablePath:process.env.RPG_CHROMIUM||undefined,args:['--no-sandbox','--no-zygote']});
 const page=await browser.newPage({viewport:{width:1180,height:820},hasTouch:true,serviceWorkers:'block'});
 const errors=[];
 page.setDefaultTimeout(5000);
 page.on('pageerror',error=>{errors.push(error.message);console.error(error.message)});
 await page.route('https://cdn.jsdelivr.net/npm/three@0.186.1/build/*',async route=>{
  const file=route.request().url().split('/').at(-1);
  await route.fulfill({body:await readFile(resolve(root,'node_modules/three/build',file)),contentType:'application/javascript'});
 });
 await page.goto('http://127.0.0.1:'+http.address().port+'/index.html',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.__encounterBootReady&&window.RPGConnectMJ);
 await page.evaluate(({endpoint,key,room})=>{
  state.encounter.participants=CC_PLAYERS.map(ccParticipant);
  state.encounter.participants.push(normalizeParticipant({id:'target',name:'Cible de recette',kind:'enemy',hp:50,maxHp:50,ac:17,initiative:10,conditions:[]}));
  saveState();render();
  document.querySelector('#rpgMjEndpoint').value=endpoint;
  document.querySelector('#rpgMjRoom').value=room;
  document.querySelector('#rpgMjKey').value=key;
  document.querySelector('#rpgMjConnect').click();
 },{endpoint,key,room});
 await page.waitForFunction(()=>RPGConnectMJ.getStatus().connected);
 for(let attempt=0;attempt<50&&!bus.rooms.get(room)?.tokens.has(characterId);attempt++)await new Promise(r=>setTimeout(r,20));
 const token=bus.rooms.get(room).tokens.get(characterId);
 assert.ok(token);
 player=new WebSocket(endpoint);
 await new Promise((ok,fail)=>{player.once('open',ok);player.once('error',fail)});
 const send=message=>player.send(JSON.stringify({v:1,...message}));
 send({type:'hello',protocolVersion:1,clientCapabilities:['table-free-v5','hybrid-resolution-v4','event-receipts','initiative-ack','attack-id-ledger','authoritative-save-v1','state-revisions','condition-revisions'],role:'player',room,characterId,token});
 await page.waitForFunction(id=>RPGConnectMJ.getStatus().players.some(p=>p.characterId===id&&p.online),characterId);
 const combatId=await page.evaluate(id=>{
  if(!RPGConnectMJ.prepareFight()||!RPGConnectMJ.validateInitiative(id,15)||!RPGConnectMJ.startFight())throw Error('Cannot start fight');
  document.querySelector('#rpgMjDialog').show();
  return RPGConnectMJ.getStatus().fight.requestId;
 },characterId);
 const base={version:1,combatId,spell:'Rayons de recette',level:2,notes:'Recette'};
 const event={id:crypto.randomUUID(),type:'spell:intent',characterId,payload:{...base,kind:'attack',attacks:[
  {id:'a',natural:1,total:22,critical:false,damage:12,damageType:'feu'},
  {id:'b',natural:20,total:20,critical:true,damage:14,damageType:'feu'}
 ]}};
 const transmit=event=>send({type:'event',event});
 transmit(event);
 const button=page.getByRole('button',{name:'Incantations',exact:true});
 await button.tap();
 const dialog=page.getByRole('dialog',{name:'Incantations reçues'});
 const cast=dialog.locator('section').filter({hasText:'Rayons de recette'});
 for(const field of await cast.locator('select').all())await field.selectOption('target');
 await cast.getByRole('button',{name:'Appliquer',exact:true}).tap();
 const hp=()=>page.evaluate(()=>state.encounter.participants.find(p=>p.id==='target').hp);
 assert.equal(await hp(),36);
 transmit(event);
 const auto={id:crypto.randomUUID(),type:'spell:intent',characterId,payload:{...base,spell:'Soin de recette',kind:'automatic',effect:'heal',amount:6}};
 transmit(auto);
 const heal=dialog.locator('section').filter({hasText:'Soin de recette'});
 await heal.locator('select').selectOption('target');
 await heal.getByRole('button',{name:'Appliquer',exact:true}).tap();
 assert.equal(await hp(),42);
 assert.equal(await cast.count(),1);
 const save={id:crypto.randomUUID(),type:'spell:intent',characterId,payload:{...base,spell:'Sauvegarde de recette',kind:'save',ability:'DEX',dc:15,failure:19,success:9,damageType:'feu'}};
 transmit(save);
 const saveCast=dialog.locator('section').filter({hasText:'Sauvegarde de recette'});
 await saveCast.getByRole('checkbox',{name:'Cible de recette'}).tap();
 await saveCast.getByRole('button',{name:'Résoudre les sauvegardes'}).tap();
 const saveDialog=page.locator('#rpgSavePopup');
 await saveDialog.locator('[data-save-die]').fill('20');
 const modifier=saveDialog.locator('[data-save-mod]');
 if(await modifier.count())await modifier.fill('0');
 await saveDialog.locator('[data-save-manual]').tap();
 assert.equal(await hp(),33);
 await button.tap();

 await saveCast.getByRole('button',{name:'Corriger les effets appliqués'}).tap();
 await page.locator('#mjUndoConfirm [data-confirm-undo]').tap();
 await page.waitForFunction(()=>state.encounter.participants.find(p=>p.id==='target').hp===42);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.__encounterBootReady&&state.encounter.participants.find(p=>p.id==='target')?.hp===42);
 assert.deepEqual(errors,[]);
 console.log('PASS · WebSocket réel · attaque multiple, 1 naturel, critique, rejeu, soin, demi-dégâts, correction, rechargement et sélection à 1180 × 820');
}catch(error){console.error(error);throw error}finally{
 player?.terminate();
 await browser?.close();
 for(const ws of bus.wss.clients)ws.terminate();
 await new Promise(r=>bus.server.close(r));
 await new Promise(r=>http.close(r));
}

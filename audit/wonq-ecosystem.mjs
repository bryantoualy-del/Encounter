import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, extname, sep} from 'node:path';
import {randomBytes} from 'node:crypto';
import {chromium} from 'playwright';

const workspace = resolve(new URL('../../', import.meta.url).pathname);
const room = 'WONQRECETTE';
const baseWonq = 'https://raw.githubusercontent.com/bryantoualy-del/Wonq/689201c0a472ebd806183b1747d3d1e481ad30ea/index.html';
process.env.PORT = '0';
process.env.RPG_CONNECT_GM_KEY = randomBytes(32).toString('hex');
const {server, wss, rooms} = await import('../../RPG-Connect/rpg-connect-server.js');
if (!server.listening) await new Promise(done => server.once('listening', done));
const endpoint = 'ws://127.0.0.1:' + server.address().port;
const types = {'.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.html':'text/html',
  '.json':'application/json', '.png':'image/png', '.webp':'image/webp'};
const http = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname.replace(/^\/Kobe\//, '/Kobe/dist/');
    const file = resolve(workspace, '.' + route);
    if (!file.startsWith(workspace + sep)) throw Error('Invalid test path');
    const body = await readFile(file);
    res.writeHead(200, {'Content-Type':types[extname(file)] || 'application/octet-stream'}).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => http.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + http.address().port;
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
const errors = [];
const roster = ['Kentaro','Brackmard','Samoth','Rufus','Nans','Zephyr','Kobe','Wonq'];
const jsonWonq = key => JSON.parse(localStorage.getItem('wonq-companion-v1') || '{}')[key];
const runIn = (page, key) => page.evaluate(jsonWonq, key);
const CHECKOUT_BASE = process.env.WONQ_BASE_HTML;

async function app(name) {
  const page = await browser.newPage({viewport:name === 'Encounter' ? {width:1280,height:800} : {width:1180,height:820},
    hasTouch:true, reducedMotion:'reduce'});
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(name + ': ' + error.message));
  await page.route(baseWonq, async route => {
    if (CHECKOUT_BASE) return route.fulfill({body:await readFile(CHECKOUT_BASE), contentType:'text/html'});
    return route.continue();
  });
  await page.route('https://cdn.jsdelivr.net/npm/three@0.186.1/build/*', async route => {
    const file = route.request().url().split('/').at(-1);
    await route.fulfill({body:await readFile(resolve(workspace,'Encounter/node_modules/three/build',file)), contentType:'text/javascript'});
  });
  await page.goto(origin + '/' + name + '/index.html', {waitUntil:'domcontentloaded'});
  return page;
}

try {
  const gm = await app('Encounter');
  await gm.waitForFunction(() => window.__encounterBootReady === true);
  // A Wonq sheet explicitly added by the MJ must be kept and bound in place.
  const priorId = await gm.evaluate(() => {
    addMonsterToCombat('pj-wonq', 1, 0, true);
    return state.encounter.participants.find(p => p.modelId === 'pj-wonq').id;
  });
  await gm.evaluate(({endpoint,room,key}) => {
    document.querySelector('#rpgMjEndpoint').value = endpoint;
    document.querySelector('#rpgMjRoom').value = room;
    document.querySelector('#rpgMjKey').value = key;
    document.querySelector('#rpgMjConnect').click();
  }, {endpoint,room,key:process.env.RPG_CONNECT_GM_KEY});
  await gm.waitForFunction(() => RPGConnectMJ.getStatus().connected);
  const clients = new Map();
  for (const name of roster) {
    const page = await app(name);
    clients.set(name, page);
    const character = name.toLowerCase();
    const token = rooms.get(room).tokens.get(character);
    assert.ok(token, 'Invitation for ' + name);
    const invite = ['RPGCONNECT',endpoint,room,character,token].join('|');
    if (name === 'Wonq') {
      await page.locator('#rpgConnectStatus').click();
      await page.locator('#rpgInvite').fill(invite);
      await page.locator('#rpgJoin button[type=submit],#rpgJoin button.primary').click();
      await page.locator('#rpgConnectStatus[data-rpg-status=connected]').waitFor();
    } else if (name === 'Kobe') {
      await page.getByRole('tab',{name:'Groupe',exact:true}).click();
      await page.getByRole('button',{name:'RPG Connect',exact:true}).click();
      await page.getByLabel('Invitation Kobe').fill(invite);
      await page.getByRole('button',{name:'Rejoindre la partie'}).click();
      await page.getByText(/Connecté · MJ en ligne/).waitFor();
    } else {
      await page.waitForFunction(() => window.RPGConnect);
      await page.evaluate(({endpoint,room,token}) => {
        document.querySelector('[name=endpoint]').value = endpoint;
        document.querySelector('[name=room]').value = room;
        document.querySelector('[name=token]').value = token;
        RPGConnect.connect();
      }, {endpoint,room,token});
      await page.waitForFunction(() => RPGConnect.getStatus().connected && RPGTable.active());
    }
  }
  await gm.waitForFunction(() => RPGConnectMJ.getStatus().players.filter(p => p.online).length === 8);
  assert.deepEqual(await gm.evaluate(() => state.encounter.participants.filter(p => p.modelId === 'pj-wonq').map(p => p.id)), [priorId]);
  assert.equal(await gm.evaluate(id => EncounterMJControl.controller(id),priorId), 'wonq');
  const wonq = clients.get('Wonq');
  const kobe = clients.get('Kobe');
  const zephyr = clients.get('Zephyr');
  await kobe.locator('#rpg-connect').getByText('Wonq',{exact:true}).waitFor();
  await zephyr.waitForFunction(() => RPGGroup.getActors().some(row => row.companionId === 'wonq'));
  await wonq.locator('#rpgTarget').selectOption({label:'Kobe Kozzo'});
  assert.match(await wonq.locator('#rpgTargetInfo').textContent(), /83\/83 PV/);

  await kobe.getByRole('tab',{name:'Combat',exact:true}).click();
  await kobe.locator('[data-combat="inspiration"].turn-command').click();
  await kobe.getByRole('dialog').getByRole('button',{name:'Wonq',exact:true}).click();
  await wonq.locator('#rpgInspiration').waitFor();
  await wonq.locator('#rpgInspirationTotal').fill('12');
  await wonq.locator('#rpgInspirationDie').fill('6');
  await wonq.locator('#rpgInspiration button').click();
  assert.match(await wonq.locator('#rpgSaveResult').textContent(), /18/);
  await wonq.locator('#rpgInspiration').waitFor({state:'hidden'});
  await gm.waitForFunction(() => RPGConnectMJ.getStatus().players.find(row => row.characterId === 'wonq')?.state?.usedInspiration);
  assert.equal(await gm.evaluate(() => RPGConnectMJ.prepareFight()), true);
  await wonq.locator('#rpgInitiative').waitFor();
  await wonq.locator('#rpgInitiativeDie').fill('17');
  await wonq.locator('#rpgInitiativeButton').click();
  await gm.waitForFunction(() => RPGConnectMJ.getStatus().fight.rolls.wonq?.total === 20);
  await gm.evaluate(() => {
    RPGConnectMJ.getStatus().fight.roster.forEach((character,index) =>
      RPGConnectMJ.validateInitiative(character, character === 'wonq' ? 20 : 10 - index));
    RPGConnectMJ.startFight();
  });
  await wonq.getByText('Round 1 · Wonq',{exact:true}).waitFor();
  await wonq.locator('#rpgChecks summary').click();
  await wonq.locator('[name=condition]').fill('Empoisonné');
  await wonq.locator('[name=duration]').fill('1');
  await wonq.locator('#rpgConditionForm button').click();
  await gm.waitForFunction(id => state.encounter.participants.find(p => p.id === id)?.conditions.some(c => c.name === 'Empoisonné'),priorId);
  await wonq.locator('#rpgClose').click();

  // Local confirmation is authoritative for HP in Table Libre.
  await wonq.locator('#thp').fill('11');
  await wonq.locator('#thp').press('Tab');
  await wonq.locator('#hpAmount').fill('15');
  await wonq.locator('#takeDamage').click();
  await gm.waitForFunction(id => {
    const p = state.encounter.participants.find(p => p.id === id);
    return p.hp === 55 && p.tempHp === 0;
  },priorId);
  await wonq.locator('#hpAmount').fill('6');
  await wonq.locator('#takeHeal').click();
  await gm.waitForFunction(id => state.encounter.participants.find(p => p.id === id).hp === 59,priorId);

  // The other direction uses the same local publication and group projection.
  await kobe.getByRole('button',{name:'Dégâts',exact:true}).click();
  await kobe.locator('[name=answer]').fill('8');
  await kobe.locator('[data-dialog-accept]').click();
  await wonq.locator('#rpgConnectStatus').click();
  await wonq.locator('#rpgTarget').selectOption({label:'Kobe Kozzo'});
  await wonq.getByText('75/83 PV', {exact:false}).waitFor();
  await wonq.locator('#rpgClose').click();

  await wonq.locator('#giveInspiration').click();
  assert.equal(await runIn(wonq,'insp'),4);
  await gm.waitForFunction(id => state.encounter.participants.find(p => p.id === id).bonusActionUsed, priorId);
  await wonq.locator('#nextTurn').click();
  await wonq.getByRole('button',{name:'Fin de tour signalée'}).waitFor();
  assert.equal(await gm.evaluate(() => activeParticipant().id),priorId);
  rooms.get(room).players.get('wonq').terminate();
  await wonq.locator('#rpgConnectStatus[data-rpg-status=offline]').waitFor();
  await wonq.locator('#rpgConnectStatus[data-rpg-status=connected]').waitFor();
  await wonq.getByRole('button',{name:'Fin de tour signalée'}).waitFor();
  assert.equal(await runIn(wonq,'insp'),4);
  assert.equal((await runIn(wonq,'econ')).bonus,1);

  for (let i=0; i<roster.length; i++) {
    await gm.evaluate(() => document.querySelector('#btnNextTurn').click());
    await gm.waitForTimeout(300);
  }
  await wonq.waitForFunction(() => document.querySelector('#round').textContent === '2');
  await gm.waitForFunction(id => {
    const p = state.encounter.participants.find(p => p.id === id);
    return !p.bonusActionUsed && !p.conditions.some(c => c.name === 'Empoisonné');
  },priorId);
  assert.equal((await runIn(wonq,'econ')).bonus,0);
  assert.equal(await runIn(wonq,'insp'),4);

  await wonq.locator('#quickShort').click();
  await wonq.locator('dialog[open] .companion-rest-go').click();
  assert.equal(await runIn(wonq,'insp'),5);
  await wonq.locator('#hpAmount').fill('10');
  await wonq.locator('#takeDamage').click();
  await wonq.locator('#quickLong').click();
  await wonq.locator('dialog[open] .companion-rest-go').click();
  await gm.waitForFunction(id => state.encounter.participants.find(p => p.id === id).hp === 59,priorId);
  assert.deepEqual(errors,[]);
  console.log('Huit Companions connectés, fiche existante liée, cibles, Inspiration, initiative et tour MJ, PV temporaires, dégâts, soins, expiration, reconnexion et repos validés.');
} finally {
  await browser.close();
  for (const client of wss.clients) client.terminate();
  wss.close();
  server.close();
  http.close();
}

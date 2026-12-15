"""Smoke tests for Kadence, on synthetic data (no personal data).

Usage:
  npm run build -- --outDir /tmp/ks-dist   (with VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY set to any value)
  npx vite preview --outDir /tmp/ks-dist --port 4173 &
  python3 tests/smoke.py            # exits 1 on failure, screenshots in /tmp/ks-shots

Supabase is mocked in the browser (page.route): reads return the synthetic tables, writes are recorded.
"""
from urllib.parse import parse_qs, urlparse
import json, re, sys, time, uuid, random, os, io, zipfile
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://localhost:4173')
SHOTS = '/tmp/ks-shots'; os.makedirs(SHOTS, exist_ok=True)
REF = 'mrqxkncxksncidkpwlib'
random.seed(1)
now = datetime.now(timezone.utc)

# --- synthetic history: 3 rotating sessions over 10 weeks, plus runs ---
PROGRAMS = {
  'Pecs du lundi': [('Développé Couché (Haltère)', 30), ('Chest Press (Machine)', 50), ('Butterfly (Pec Deck)', 60)],
  'Dos / Biceps': [('Tirage Poitrine (Poulie)', 60), ('Rowing Assis (Machine)', 55), ('Curl Marteau (Haltère)', 14)],
  'Épaules / Triceps': [('Développé Militaire (Haltère)', 32), ('Élévation Latérale (Poulie)', 7), ('Extension Triceps Corde', 25), ('Traction', 0)],
}
workouts, sets = [], []
d = now - timedelta(days=70)
i = 0
while d < now - timedelta(days=1):
    title = list(PROGRAMS)[i % 3]; i += 1
    wid = str(uuid.uuid4())
    workouts.append({'id': wid, 'title': title, 'started_at': d.isoformat(), 'ended_at': (d + timedelta(minutes=65)).isoformat()})
    for pos, (ex, kg) in enumerate(PROGRAMS[title]):
        for k in range(4):
            sets.append({'workout_id': wid, 'exercise': ex, 'position': pos, 'set_index': k, 'set_type': 'warmup' if k == 0 else 'normal',
                         'weight_kg': round(kg * (0.6 if k == 0 else 1) + i * 0.2, 1), 'reps': random.choice([6, 7, 8, 10]), 'duration_seconds': None, 'distance_km': None, 'superset_id': None})
    d += timedelta(days=random.choice([2, 2, 3]))
runs = [{'id': f'r{j}', 'done_at': (now - timedelta(days=60 - j * 5)).isoformat(), 'distance_km': 5 + j % 4, 'duration_s': int((5 + j % 4) * 370), 'avg_hr': 150, 'calories': 400, 'feel': 3, 'source': 'strava', 'notes': f'Course {j}', 'session_key': None} for j in range(10)]
# 1.32.0: the most recent run has its detail (trace, splits, heart rate), as after a Strava archive import.
FX = json.load(open(os.path.join(os.path.dirname(__file__), 'fixtures', 'run-track.json')))
runs[9].update({'stats': FX['stats'], 'track': FX['track'], 'distance_km': 5.2, 'duration_s': FX['stats']['moving_s'], 'avg_hr': FX['stats']['hr_avg'], 'notes': 'Sortie du soir'})
# 1.36.0: the same loop run three weeks earlier, a little slower (same route on the run detail).
runs.append({**runs[9], 'id': 'r10', 'done_at': (now - timedelta(days=21)).isoformat(), 'duration_s': FX['stats']['moving_s'] + 60, 'stats': {**FX['stats'], 'moving_s': FX['stats']['moving_s'] + 60}, 'notes': 'Boucle du parc'})
# 1.18.0: one incline walk (12-3-30, felt easy): must not count as a run, and raises the template's level.
runs.append({'id': 'w1', 'done_at': (now - timedelta(days=3)).isoformat(), 'distance_km': 2.4, 'duration_s': 1800, 'avg_hr': 130, 'calories': 250, 'feel': 2, 'source': 'timer', 'notes': '12-3-30', 'session_key': 'tpl:12-3-30', 'activity': 'incline_walk', 'speed_kmh': 4.8, 'incline_pct': 12, 'elevation_m': 288, 'segments': None})

# 1.19.0: friends' feed (Léa is a friend, Inès asks).
social = {
  'social_profiles': [{'user_id': 'u1', 'name': 'Kilian', 'invite_code': 'KIL12345', 'share_mode': 'ask'}, {'user_id': 'f1', 'name': 'Léa', 'invite_code': 'LEA12345', 'share_mode': 'ask'}, {'user_id': 'f2', 'name': 'Inès', 'invite_code': 'INE12345', 'share_mode': 'ask'}],
  'friendships': [{'id': 'fr1', 'requester': 'u1', 'addressee': 'f1', 'status': 'accepted', 'created_at': now.isoformat()}, {'id': 'fr2', 'requester': 'f2', 'addressee': 'u1', 'status': 'pending', 'created_at': now.isoformat()}],
  'posts': [{'id': 'p1', 'user_id': 'f1', 'kind': 'run', 'ref_id': 'x', 'title': 'Fractionné 4 × 6 min', 'note': 'Prête pour le 10 km', 'done_at': (now - timedelta(hours=2)).isoformat(), 'stats': {'km': 8.2, 'secs': 2790, 'held': 4, 'of': 4, 'bars': [[10, 0.3, 'easy'], [6, 1, 'tempo'], [2, 0.2, 'recovery'], [6, 1, 'tempo'], [10, 0.3, 'easy']]}}],
  'reactions': [{'post_id': 'p1', 'user_id': 'f2'}],
  'comments': [{'id': 'c1', 'post_id': 'p1', 'user_id': 'f1', 'body': 'Dernier effort à fond', 'created_at': now.isoformat()}],
  'blocks': [], 'reports': [],
}
T = {**social, 'grants': [], 'feedback': [], 'workouts': workouts, 'sets': sets, 'custom_exercises': [], 'coach_plans': [], 'routines': [], 'run_profile': [], 'run_logs': runs, 'scheduled_pushes': [], 'push_subscriptions': [], 'shoes': []}
writes, errors, rpcs, patches = [], [], [], []
sess = {"access_token": "x.y.z", "token_type": "bearer", "expires_in": 3600, "expires_at": int(time.time()) + 3600, "refresh_token": "r",
        "user": {"id": "u1", "email": "test@example.com", "user_metadata": {}, "aud": "authenticated", "role": "authenticated"}}

def handle(route, req):
    url = req.url
    if '/rest/v1/rpc/redeem_invite' in url:
        rpcs.append('redeem_invite')
        code = (req.post_data_json or {}).get('p_code', '')
        body = {'seat': 7, 'ends_at': (now + timedelta(days=365)).isoformat()} if code.upper() == 'KAD-TEST-0001' else {'error': 'Code inconnu, expiré ou déjà utilisé.'}
        if 'seat' in body: T['grants'] = [{'kind': 'beta', 'seat': 7, 'starts_at': now.isoformat(), 'ends_at': body['ends_at'], 'revoked_at': None}]
        return route.fulfill(status=200, body=json.dumps(body), headers={'content-type': 'application/json'})
    if '/rest/v1/rpc/request_friend' in url:
        rpcs.append('request_friend')
        return route.fulfill(status=200, body=json.dumps({'name': 'Tom', 'status': 'pending'}), headers={'content-type': 'application/json'})
    if '/rest/v1/rpc/respond_friend' in url:
        rpcs.append('respond_friend')
        T['friendships'][1]['status'] = 'accepted'
        return route.fulfill(status=200, body='null', headers={'content-type': 'application/json'})
    if '/rest/v1/rpc/' in url:
        return route.fulfill(status=200, body='false', headers={'content-type': 'application/json'})
    if '/auth/v1/user' in url and req.method == 'PUT':
        sess['user']['user_metadata'].update((req.post_data_json or {}).get('data') or {})
        return route.fulfill(status=200, body=json.dumps(sess['user']), headers={'content-type': 'application/json'})
    if '/auth/v1/' in url:
        return route.fulfill(status=200, body=json.dumps(sess['user'] if '/auth/v1/user' in url else {}), headers={'content-type': 'application/json'})
    m = re.search(r'/rest/v1/(\w+)', url)
    if not m:
        return route.fulfill(status=200, body='{}', headers={'content-type': 'application/json'})
    t, meth = m.group(1), req.method
    if meth == 'GET':
        rows = T.get(t, [])
        if t == 'social_profiles' and 'user_id=eq.' in url:
            rows = [r for r in rows if 'user_id=eq.' + r['user_id'] in url]
        mid = re.search(r'[?&]id=eq\.([^&]+)', url)
        if mid: rows = [r for r in rows if str(r.get('id')) == mid.group(1)]
        mins = re.search(r'[?&]id=in\.%28([^&]+)%29', url) or re.search(r'[?&]id=in\.\(([^&)]+)\)', url)
        if mins: rows = [r for r in rows if str(r.get('id')) in mins.group(1).replace('%2C', ',').replace('%22', '').replace('"', '').split(',')]
        if 'vnd.pgrst.object' in (req.headers.get('accept') or ''):
            if not rows: return route.fulfill(status=406, body=json.dumps({'code': 'PGRST116', 'message': 'no rows'}), headers={'content-type': 'application/json'})
            return route.fulfill(status=200, body=json.dumps(rows[0]), headers={'content-type': 'application/json'})
        if 'head' in req.method.lower() or (req.headers.get('prefer') or '').find('count=exact') >= 0:
            return route.fulfill(status=200, body=json.dumps(rows), headers={'content-type': 'application/json', 'content-range': f'0-{max(0, len(rows) - 1)}/{len(rows)}'})
        off = int((re.search(r'offset=(\d+)', url) or [0, 0])[1]); lim = int((re.search(r'limit=(\d+)', url) or [0, 100000])[1])
        rng = req.headers.get('range')
        if rng: a, b = map(int, rng.split('-')); off, lim = a, b - a + 1
        return route.fulfill(status=200, body=json.dumps(rows[off:off + lim]), headers={'content-type': 'application/json'})
    body = req.post_data_json if req.post_data else None
    writes.append((meth, t))
    if meth == 'PATCH':
        mid = re.search(r'[?&]id=eq\.([^&]+)', url)
        patches.append((t, mid.group(1) if mid else None, body))
        for r in T.get(t, []):
            if mid and str(r.get('id')) == mid.group(1): r.update(body or {})
    if meth == 'POST' and t == 'run_profile' and 'merge-duplicates' in (req.headers.get('prefer') or ''):
        T[t] = [{**(T[t][0] if T[t] else {}), **body}]
        return route.fulfill(status=201, body=json.dumps([T[t][0]]), headers={'content-type': 'application/json'})
    if meth == 'POST':
        rows = body if isinstance(body, list) else [body]
        out = []
        for x in rows:
            x = dict(x); x.setdefault('id', str(uuid.uuid4())); T.setdefault(t, []).append(x); out.append(x)
        single = 'vnd.pgrst.object' in (req.headers.get('accept') or '')
        return route.fulfill(status=201, body=json.dumps(out[0] if single else out), headers={'content-type': 'application/json'})
    return route.fulfill(status=204, body='')

fails = []
def check(cond, label):
    print(('OK   ' if cond else 'FAIL ') + label)
    if not cond: fails.append(label)

with sync_playwright() as p:
    exe = '/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None
    b = p.chromium.launch(executable_path=exe, args=['--no-sandbox']) if exe else p.chromium.launch()
    for mode in ['dark', 'light']:
        pg = b.new_page(viewport={'width': 390, 'height': 844})
        pg.on('pageerror', lambda e: errors.append(f'{mode} PAGEERR {e}'))
        pg.on('console', lambda m: errors.append(f'{mode} CONSOLE {m.text[:200]}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        pg.route(re.compile(r'.*supabase\.co/.*'), handle)
        pg.route(re.compile(r'.*/version\.json.*'), lambda r, q: r.fulfill(status=404, body=''))
        pg.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', JSON.stringify({json.dumps(sess)}))")
        pg.emulate_media(color_scheme=mode)
        for path in ['/', '/exercices', '/progres', '/course', '/coach', '/profil', '/reglages', '/reglages/compte', '/historique', '/variante', '/tapis', '/amis', '/amis/gerer']:
            pg.goto(BASE + path); pg.wait_for_timeout(1200)
            sw = pg.evaluate('document.documentElement.scrollWidth')
            check(sw <= 390, f'{mode} {path} no horizontal overflow ({sw})')
            check(pg.locator('main').count() > 0, f'{mode} {path} renders')
            if path == '/':
                cached = pg.evaluate("Object.keys(localStorage).some((k) => k.startsWith('ks-data:'))")
                check(cached, f'{mode} data kept on the device for the next launch')
                # Next launch without network: the home opens on the kept data, no skeleton.
                cut = re.compile(r'.*supabase\.co/(rest|functions)/.*'); drop = lambda r, q: r.abort()
                pg.route(cut, drop)
                pg.goto(BASE + '/'); pg.wait_for_timeout(600)
                check(pg.locator('[role=status][aria-label^="Chargement"]').count() == 0 and (pg.locator('.week .dot.k-gym, .week .dot.k-run').count() > 0 or pg.get_by_text('Démarrer la séance').count() > 0), f'{mode} launch without network opens on the kept data')
                pg.unroute(cut, drop)
                pg.goto(BASE + '/'); pg.wait_for_timeout(1200)
                gaps = pg.evaluate("(() => { const n = document.querySelector('.nav-in').getBoundingClientRect(); const a = [...document.querySelectorAll('.nav-in a')].map((x) => x.getBoundingClientRect()); return [a[0].left - n.left, n.right - a[a.length - 1].right]; })()")
                check(abs(gaps[0] - gaps[1]) < 2, f'{mode} tab bar centred ({gaps})')
            if path == '/exercices':
                # 1.44.7: the last sets in an exercise sheet carry their unit ("5,4 kg × 7"; "8 reps" at 0 kg).
                pg.get_by_role('button', name='Voir Traction', exact=True).first.click(); pg.wait_for_timeout(600)
                st = pg.locator('.sheet').inner_text()
                check(re.search(r'Dernière fois : \d[\d,]* (kg × \d+|reps?)', st) is not None, f'{mode} exercise sheet: last sets with their unit ({st[st.find("Record"):][:60]!r})')
                pg.get_by_role('button', name='Fermer').first.click(); pg.wait_for_timeout(300)
            if path == '/variante':
                # 1.44.4: a variant identical to its base exercise cannot be saved (it would only copy it).
                pg.goto(BASE + '/variante?nom=' + 'Développé militaire (haltères)'); pg.wait_for_timeout(800)
                save_btn = pg.get_by_role('button', name='Enregistrer la variante')
                check(save_btn.is_disabled() and pg.get_by_text("même nom que l'exercice de base").count() == 1, f'{mode} variant identical to its base cannot be saved')
                pg.get_by_role('button', name='Pronation').click(); pg.wait_for_timeout(200)
                check(save_btn.is_enabled() and pg.get_by_text('Développé militaire (haltères, prise pronation)').count() == 1, f'{mode} variant with a change can be saved')
            if path == '/coach':
                # Regression 1.5.4: a 3-digit load must not slide under the + button of the stepper.
                over = pg.evaluate("""() => { const b = document.querySelector('button[aria-label^="Plus de charge"]'); if (!b) return -1;
                  const v = b.previousElementSibling.querySelector('.display'); v.firstChild.textContent = '102,5';
                  v.style.fontSize = '19px'; // what the component picks for a 5-character value
                  return Math.round(v.getBoundingClientRect().right - b.getBoundingClientRect().left); }""")
                check(over <= 0, f'{mode} coach stepper value fits ({over})')
                pg.goto(BASE + path); pg.wait_for_timeout(1200)
            pg.screenshot(path=f'{SHOTS}/{mode}{path.replace("/", "-") or "-home"}.png', full_page=True)
        pg.close()

    # 1.30.0: the redesigned screens fit small and large iPhones.
    for w in [360, 430]:
        pg = b.new_page(viewport={'width': w, 'height': 844})
        pg.route(re.compile(r'.*supabase\.co/.*'), handle)
        pg.route(re.compile(r'.*/version\.json.*'), lambda r, q: r.fulfill(status=404, body=''))
        pg.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', JSON.stringify({json.dumps(sess)}))")
        for path in ['/', '/profil', '/reglages', '/reglages/compte']:
            pg.goto(BASE + path); pg.wait_for_timeout(1000)
            sw = pg.evaluate('document.documentElement.scrollWidth')
            check(sw <= w, f'{w}px {path} no horizontal overflow ({sw})')
        pg.goto(BASE + '/'); pg.wait_for_timeout(800)
        pg.evaluate('window.scrollTo(0, 400)'); pg.wait_for_timeout(400)
        check(pg.locator('.compact-bar.on').count() == 1, f'{w}px compact title bar appears on scroll')
        pg.screenshot(path=f'{SHOTS}/w{w}-home-scrolled.png')
        pg.close()

    # 1.39.0: « Cœur et forme » (Apple Health figures, faked here: the iPhone bridge is absent).
    DAYMS = 86400000; nowms = int(now.timestamp() * 1000)
    fake = {'available': True,
            'vo2max': [{'t': nowms - i * 4 * DAYMS, 'v': 44.0 - i * 0.05} for i in range(30)],
            'resting': [{'t': nowms - i * DAYMS, 'v': (58 if i < 3 else 52)} for i in range(110)],
            'hrv': [{'t': nowms - i * DAYMS, 'v': (38 if i < 3 else 55)} for i in range(110)],
            'walking': [{'t': nowms - i * DAYMS, 'v': 95 + i * 0.05} for i in range(110)],
            'sleep': [{'t': nowms - i * DAYMS, 'v': (5.2 if i < 3 else 7.4)} for i in range(110)]}
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.on('pageerror', lambda e: errors.append(f'cardio PAGEERR {e}'))
    pg.route(re.compile(r'.*supabase\.co/.*'), handle)
    pg.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', JSON.stringify({json.dumps(sess)})); window.__KS_CARDIO__ = {json.dumps(fake)};")
    pg.goto(BASE + '/progres'); pg.wait_for_timeout(1200)
    card = pg.locator('[aria-label="Cœur et forme"]')
    check(card.count() == 1 and card.get_by_role('button', name='Lire Apple Santé').count() == 1, 'cardio card offers to read Apple Health')
    card.get_by_role('button', name='Lire Apple Santé').click(); pg.wait_for_timeout(600)
    txt = card.inner_text()
    check('VO2 max' in txt and '43,8' in txt and 'FC au repos' in txt and 'Variabilité' in txt, 'cardio figures shown')
    check('récupère moins bien' in txt, 'cardio readiness warning from resting HR and HRV')
    check('Sommeil' in txt and 'nuits courtes (5 h 12' in txt, 'sleep shown and short nights in the warning')
    card.scroll_into_view_if_needed(); pg.screenshot(path=f'{SHOTS}/flow-cardio.png')
    pg.goto(BASE + '/'); pg.wait_for_timeout(1500)
    check(pg.locator('[aria-label="Récupération"]').count() == 1, 'home shows the recovery warning once linked')
    pg.close()

    # Session flow: routines from history, start, validate, finish, coach.
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.on('pageerror', lambda e: errors.append(f'flow PAGEERR {e}'))
    pg.route(re.compile(r'.*supabase\.co/.*'), handle)
    pg.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', JSON.stringify({json.dumps(sess)}))")
    pg.goto(BASE + '/'); pg.wait_for_timeout(1200)
    pg.get_by_text('Créer depuis mon historique').click(); pg.wait_for_timeout(1200)
    check(len(T['routines']) >= 3, 'routines created from history')
    pg.get_by_role('button', name='Démarrer la séance', exact=True).click(); pg.wait_for_timeout(800)
    # Simulated 300 px keyboard: the dock must sit right above it.
    pg.evaluate("document.documentElement.style.setProperty('--kb','300px'); document.body.classList.add('kb-open')")
    pg.wait_for_timeout(100)
    db = pg.evaluate("document.querySelector('.dock').getBoundingClientRect().bottom")
    check(abs(db - (844 - 300)) < 2, f'dock lifted above keyboard ({db})')
    pg.screenshot(path=f'{SHOTS}/flow-keyboard.png')
    pg.evaluate("document.documentElement.style.setProperty('--kb','0px'); document.body.classList.remove('kb-open')")
    for i in range(3):
        v = pg.locator('.dock').get_by_role('button', name='Valider')
        if v.count(): v.click(); pg.wait_for_timeout(200)
        if i == 0:
            check(pg.locator('.session-head .head-rest').count() == 1, 'rest countdown shown in session header')
            pg.screenshot(path=f'{SHOTS}/flow-rest-head.png')
            # Long session: wide numbers must not push the rest countdown out of the header.
            pg.evaluate("""() => { const b = document.querySelectorAll('.session-head .session-stats > span:not(.head-rest) b');
              ['28:35', '12 998', '12/20'].forEach((t, k) => { if (b[k]) b[k].textContent = t; });
              const r = document.querySelector('.session-head .head-rest b'); if (r) r.textContent = '10:07'; }""")
            over = pg.evaluate("""() => { const h = document.querySelector('.session-head .session-stats').getBoundingClientRect();
              const r = document.querySelector('.session-head .head-rest').getBoundingClientRect();
              return Math.round(r.right - (h.right - 14)); }""")
            check(over <= 0, f'rest countdown fits in the header with long numbers ({over} px over)')
            pg.screenshot(path=f'{SHOTS}/flow-rest-head-long.png')
            # 1.44.6: the watch view's rest screen shows the next set as it will be filled
            # (last time's values) with its unit, not « 0 × » when its fields are still empty.
            pg.goto(BASE + '/montre'); pg.wait_for_timeout(1000)
            nxt = pg.locator('.watch').get_by_text('Ensuite', exact=False)
            nt = nxt.first.inner_text() if nxt.count() else ''
            check(' kg × ' in nt and ' 0 kg' not in nt, f'watch rest screen shows the next set ({nt!r})')
            pg.screenshot(path=f'{SHOTS}/flow-montre-rest.png')
            pg.goto(BASE + '/seance'); pg.wait_for_timeout(1000)
        s = pg.get_by_role('button', name='Passer', exact=True)
        if s.count(): s.click(); pg.wait_for_timeout(200)
    n0 = len(T['workouts'])
    pg.locator('.session-head').get_by_role('button', name='Terminer').click(); pg.wait_for_timeout(300)
    pg.locator('.sheet').get_by_role('button', name='Terminer').click(); pg.wait_for_timeout(1500)
    check(len(T['workouts']) == n0 + 1, 'finished session saved')
    check('/coach' in pg.url, 'redirected to coach after session')
    pg.screenshot(path=f'{SHOTS}/flow-coach.png', full_page=True)
    check(pg.get_by_text('Zone travaillée').count() == 1, 'coach shows session analysis')
    check(pg.locator('.bm svg').count() == 2, 'body map front and back drawn')
    check(pg.locator('.bm-m.hit').count() > 0, 'worked muscles highlighted')
    pg.locator('.ana-head').first.click(); pg.wait_for_timeout(200)
    check(pg.locator('.ana-more').count() == 1, 'muscle row expands with explanation')

    # Analysis in the history sheet.
    pg.goto(BASE + '/historique'); pg.wait_for_timeout(1200)
    pg.locator('.list button').filter(has_not_text=' km').first.click(); pg.wait_for_timeout(600)
    check(pg.locator('.wsheet .ana').count() == 2, 'history sheet shows analysis')
    pg.screenshot(path=f'{SHOTS}/flow-sheet.png', full_page=False)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)

    # Regression 1.5.3: a routine using library names must pick up the coach plan
    # and history stored under the imported (Hevy) names.
    T['coach_plans'] = [{'id': 'cp1', 'exercise': 'Développé Couché (Haltère)', 'target_kg': 77, 'target_reps': 7, 'reason': 'test'}]
    T['routines'] = [{'id': 'rlib', 'name': 'Pecs bibliothèque', 'position': 0, 'exercises': [
        {'name': 'Développé couché (haltères)', 'sets': [{'type': 'normal'}, {'type': 'normal'}]},
        {'name': 'Pec deck (machine)', 'sets': [{'type': 'normal'}]}]}]
    # 1.44.5: a routine opened before the data is loaded shows its content, and a fixed load
    # with decimals can be typed in the routine editor.
    pg.goto(BASE + '/routines/rlib'); pg.wait_for_timeout(1000)
    check(pg.locator('main input').first.input_value() == 'Pecs bibliothèque', 'routine opened directly shows its name and exercises')
    kg_in = pg.get_by_role('textbox', name='Charge fixe en kg, série 1').first
    kg_in.click(timeout=3000); kg_in.press_sequentially('22,5'); pg.wait_for_timeout(200)
    check(kg_in.input_value() == '22,5', f'routine fixed load keeps decimals ({kg_in.input_value()})')
    pg.goto(BASE + '/'); pg.wait_for_timeout(1200)
    pg.get_by_role('button', name='Démarrer Pecs bibliothèque').click(); pg.wait_for_timeout(800)
    body = pg.locator('main').inner_text()
    check(pg.get_by_role('button', name='Options de Développé Couché (Haltère)').count() == 1, 'library routine name resolved to history name')
    check('Butterfly (pec deck)' in body, 'pec deck resolved to Butterfly history')
    vals = [v.replace(',', '.') for v in pg.locator('main input').evaluate_all('els => els.map(e => e.value)')]
    check('77' in vals or '77.0' in vals, f'coach plan load applied ({vals[:6]})')
    # 1.8.0: automatic warm-up (50 % × 5, 75 % × 3) before the first heavy exercise of the muscle.
    check(vals[:4] == ['38.5', '5', '58', '3'], f'automatic warm-up from the working load ({vals[:4]})')
    pg.screenshot(path=f'{SHOTS}/flow-library-routine.png', full_page=True)
    # 1.24.0: one more warm-up set (like the last one, before the working sets), and the kilos
    # lifted count warm-ups (load × reps as typed).
    pg.get_by_role('button', name="Ajouter une série d'échauffement à Développé Couché (Haltère)").click(); pg.wait_for_timeout(300)
    vals = [v.replace(',', '.') for v in pg.locator('main input').evaluate_all('els => els.map(e => e.value)')]
    check(vals[:6] == ['38.5', '5', '58', '3', '58', '3'], f'extra warm-up added before the working sets ({vals[:6]})')
    pg.get_by_role('button', name='Valider la série 1').first.click(); pg.wait_for_timeout(400)
    head = re.sub(r'\s', '', pg.locator('.session-head').inner_text())
    check('193kg' in head, f'warm-up counted in kilos lifted ({head[:60]})')
    pg.get_by_role('button', name='Annuler la validation de la série 1').first.click(); pg.wait_for_timeout(300)
    sk = pg.get_by_role('button', name='Passer', exact=True)
    if sk.count(): sk.click(); pg.wait_for_timeout(200)
    # 1.25.0: × beside each set removes it at once; « Changer d'exercice » offers the same muscle.
    card = pg.locator('section.ex-card').first
    n_rows = card.locator('.set-row').count()
    card.get_by_role('button', name='Supprimer la série 3').click(); pg.wait_for_timeout(200)
    check(card.locator('.set-row').count() == n_rows - 1, f'set removed with its × button ({n_rows} → {card.locator(".set-row").count()})')
    pg.get_by_role('button', name='Options de Développé Couché (Haltère)').click(); pg.wait_for_timeout(200)
    pg.get_by_role('button', name="Changer d'exercice").click(); pg.wait_for_timeout(200)
    alts = pg.locator('.ex-menu button').all_inner_texts()
    check(any('Chest press (machine)' in t and 'Dernière fois' in t for t in alts), f'similar exercises offered, done ones with last load ({[t.split(chr(10))[0] for t in alts[:4]]})')
    pg.screenshot(path=f'{SHOTS}/flow-swap.png')
    pg.locator('.ex-menu button', has_text='Chest Press (Machine)').first.click(); pg.wait_for_timeout(400)
    names = pg.locator('section.ex-card').evaluate_all('els => els.map(e => e.getAttribute("aria-label"))')
    check(names[0] == 'Chest Press (Machine)' and 'Développé Couché (Haltère)' not in names, f'exercise swapped ({names})')
    sw = pg.evaluate('document.documentElement.scrollWidth')
    check(sw <= 390, f'session with × buttons fits the width ({sw})')
    pg.locator('.session-head').get_by_role('button', name='Terminer').click(); pg.wait_for_timeout(300)
    d = pg.locator('.sheet').get_by_role('button', name='Abandonner')
    if d.count(): d.click(); pg.wait_for_timeout(500)

    # 1.44.3: during a lighter week, an exercise swapped in the session keeps the remaining sets.
    pg.evaluate("localStorage.setItem('app-sport-deload', JSON.stringify({ until: Date.now() + 86400000, last: Date.now() }))")
    pg.goto(BASE + '/'); pg.wait_for_timeout(1200)
    pg.get_by_role('button', name='Démarrer Pecs bibliothèque').click(); pg.wait_for_timeout(800)
    card = pg.locator('section.ex-card').first
    card.get_by_role('button', name=re.compile('Ajouter une série à')).click(); pg.wait_for_timeout(200)
    n_rows = card.locator('.set-row').count()
    pg.get_by_role('button', name='Options de Développé Couché (Haltère)').click(); pg.wait_for_timeout(200)
    pg.get_by_role('button', name="Changer d'exercice").click(); pg.wait_for_timeout(200)
    pg.locator('.ex-menu button', has_text='Chest Press (Machine)').first.click(); pg.wait_for_timeout(400)
    n_after = pg.locator('section.ex-card').first.locator('.set-row').count()
    check(n_after == n_rows, f'lighter week: swap keeps the remaining sets ({n_rows} → {n_after})')
    pg.locator('.session-head').get_by_role('button', name='Terminer').click(); pg.wait_for_timeout(300)
    d = pg.locator('.sheet').get_by_role('button', name='Abandonner')
    if d.count(): d.click(); pg.wait_for_timeout(500)
    pg.evaluate("localStorage.removeItem('app-sport-deload')")

    # 1.44.3: a failed read of the shoes keeps the pairs known on the device.
    T['shoes'] = [{'id': 'sh0', 'name': 'Paire test', 'start_km': 0, 'max_km': 700, 'is_default': True, 'retired_at': None, 'created_at': now.isoformat()}]
    kept = "Object.keys(localStorage).filter((k) => k.startsWith('ks-data:')).map((k) => JSON.parse(localStorage.getItem(k)).shoes.length)[0]"
    pg.goto(BASE + '/'); pg.wait_for_timeout(1200)
    cut = re.compile(r'.*supabase\.co/rest/v1/shoes.*'); fail = lambda r, q: r.fulfill(status=500, body='{"message":"down"}', headers={'content-type': 'application/json'})
    n_known = pg.evaluate(kept)
    pg.route(cut, fail); pg.goto(BASE + '/'); pg.wait_for_timeout(1200)
    check(n_known == 1 and pg.evaluate(kept) == 1, 'shoes kept when their read fails')
    pg.unroute(cut, fail); T['shoes'] = []

    # Running plan creation from history.
    # 1.16.0: four simple questions, the coach places the week around the long-run day.
    pg.goto(BASE + '/course'); pg.wait_for_timeout(1200)
    pg.get_by_role('button', name='10 km').click(); pg.wait_for_timeout(200)
    pg.get_by_role('button', name='3 sorties').click(); pg.wait_for_timeout(100)
    pg.get_by_role('button', name='Samedi').click(); pg.wait_for_timeout(200)
    pg.screenshot(path=f'{SHOTS}/flow-course-week.png', full_page=True)
    pg.get_by_role('button', name='Suivant').click(); pg.wait_for_timeout(200)
    check('Ta course objectif : 10 km' in pg.locator('main').inner_text() and pg.get_by_text('Nom de la course (facultatif)').count() == 1, 'goal race step names the distance and asks for a name')
    dw = pg.evaluate("Math.round(document.querySelector('input[type=date]').getBoundingClientRect().right)")
    check(dw <= 390 - 16, f'goal race date field inside the screen ({dw})')
    pg.screenshot(path=f'{SHOTS}/flow-course-goal.png')
    pg.get_by_role('button', name='Pas de course prévue').click(); pg.wait_for_timeout(400)
    check(pg.get_by_label('Temps de référence').input_value() != '', 'running level prefilled from history')
    week = pg.locator('section[aria-label="Ta semaine type"]').inner_text()
    check('Samedi' in week and 'Sortie longue' in week and 'Séance rythmée' in week, 'coach places the week around the long-run day')
    check(pg.get_by_text('Plan de coach (fixe)').count() == 1, 'coach plan offered for a 10 km')
    pg.screenshot(path=f'{SHOTS}/flow-course-summary.png', full_page=True)
    pg.get_by_role('button', name='Créer mon plan').click(); pg.wait_for_timeout(1200)
    check(T['run_profile'][-1].get('plan_kind') == 'coach', 'fixed coach plan chosen by default')
    check(len(T['run_profile']) == 1, 'running plan saved')
    check(pg.locator('.hero').count() > 0, 'running plan shows next session')
    check(pg.locator('section[aria-label="Ce que tu fais"] li').count() >= 1, 'session explained step by step')
    check(T['run_profile'][-1]['schedule'][5] == 'long', 'long run saved on the chosen day')
    pg.screenshot(path=f'{SHOTS}/flow-course.png', full_page=True)
    # 1.27.0: not 100 % and moving a session.
    pg.get_by_role('button', name='Déplacer').click(); pg.wait_for_timeout(300)
    # The current day of the session is highlighted (primary): pick another one, whatever today is.
    chips = pg.locator('.card', has_text='Dans la même semaine').locator('button:not(.primary)')
    if chips.count() > 0:
        chips.first.click(); pg.wait_for_timeout(1200)
        check(len(T['run_profile'][-1].get('moves') or {}) == 1, 'session moved to another day')
    pg.get_by_role('button', name='Pas à 100 % ?').click(); pg.wait_for_timeout(300)
    pg.get_by_role('button', name=re.compile('^Fatigué')).click(); pg.wait_for_timeout(1200)
    ps = T['run_profile'][-1].get('pauses') or []
    check(len(ps) == 1 and ps[0]['kind'] == 'fatigue', 'tired: pause saved')
    check("Fatigué · jusqu'au" in pg.locator('main').inner_text(), 'tired: banner shown, plan adjusted')
    pg.screenshot(path=f'{SHOTS}/flow-course-pause.png', full_page=True)
    pg.get_by_role('button', name='Je vais mieux, reprendre le plan').click(); pg.wait_for_timeout(1200)
    check(not (T['run_profile'][-1].get('pauses') or []), 'pause ended')

    # 1.40.0: recovery lagging (Apple Health, faked) and a hard run within 3 days: one tap lightens the plan.
    pr = b.new_page(viewport={'width': 390, 'height': 844})
    pr.on('pageerror', lambda e: errors.append(f'lighten PAGEERR {e}'))
    pr.route(re.compile(r'.*supabase\.co/.*'), handle)
    pr.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', JSON.stringify({json.dumps(sess)})); localStorage.setItem('app-sport-cardio', '1'); window.__KS_CARDIO__ = {json.dumps(fake)};")
    pr.goto(BASE + '/'); pr.wait_for_timeout(1500)
    rec = pr.locator('[aria-label="Récupération"]')
    check(rec.count() == 1, 'recovery warning on home with a running plan')
    btn = rec.get_by_role('button', name='Alléger les 3 prochains jours')
    if btn.count():
        rec.scroll_into_view_if_needed(); pr.screenshot(path=f'{SHOTS}/flow-lighten.png')
        btn.click(); pr.wait_for_timeout(1200)
        ps = T['run_profile'][-1].get('pauses') or []
        check(len(ps) == 1 and ps[0]['kind'] == 'fatigue', f'lighten: fatigue pause saved ({ps})')
        check(rec.get_by_role('button', name='Alléger les 3 prochains jours').count() == 0, 'lighten: button gone once the plan is lightened')
        T['run_profile'][-1]['pauses'] = []
    else:
        print('INFO lighten: no hard run in the next 3 days today, button not expected')
    # 1.40.0: the watch's VO2 max climbs while the running level has not moved for weeks.
    keep_upd = {k: T['run_profile'][-1].get(k) for k in ('updated_at', 'ref_distance_km', 'ref_time_s')}
    # A level no logged run beats (else the coach already offers to update the paces).
    T['run_profile'][-1].update({'updated_at': (now - timedelta(days=80)).isoformat(), 'ref_distance_km': 5, 'ref_time_s': 1200})
    pr.add_init_script("window.__KS_CARDIO__.vo2max = window.__KS_CARDIO__.vo2max.map((p, i) => ({ t: p.t, v: 46 - i * 0.12 }));")
    pr.goto(BASE + '/progres'); pr.wait_for_timeout(1500)
    nudge = pr.locator('[aria-label="VO2 max en hausse"]')
    check(nudge.count() == 1 and 'cours un 5 km' in nudge.inner_text(), 'VO2 max up, level unchanged: test suggested')
    if nudge.count(): nudge.scroll_into_view_if_needed(); pr.screenshot(path=f'{SHOTS}/flow-vo2-nudge.png')
    T['run_profile'][-1].update(keep_upd)
    pr.close()

    # 1.40.0: weather of the next run (Open-Meteo, faked: 29 °C felt at every hour, strong wind).
    def meteo(route, req):
        q = parse_qs(urlparse(req.url).query); day = q['start_date'][0]
        hours = [f'{day}T{h:02d}:00' for h in range(24)]
        route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({'hourly': {
            'time': hours, 'temperature_2m': [27] * 24, 'apparent_temperature': [29] * 24, 'precipitation_probability': [10] * 24,
            'wind_speed_10m': [35] * 24, 'wind_gusts_10m': [55] * 24}}))
    pw = b.new_page(viewport={'width': 390, 'height': 844})
    pw.on('pageerror', lambda e: errors.append(f'weather PAGEERR {e}'))
    pw.route(re.compile(r'.*supabase\.co/.*'), handle)
    pw.route(re.compile(r'.*api\.open-meteo\.com/.*'), meteo)
    pw.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', JSON.stringify({json.dumps(sess)})); localStorage.setItem('app-sport-run-spot', JSON.stringify({{lat: 50.67, lon: 4.61}}));")
    pw.goto(BASE + '/course'); pw.wait_for_timeout(1500)
    label = pw.locator('.hero .label').first.inner_text() if pw.locator('.hero .label').count() else ''
    wx = pw.locator('[aria-label="Météo de la sortie"]')
    if re.search("Aujourd|Demain", label, re.I):
        check(wx.count() == 1, 'weather shown for a run today or tomorrow')
        t = wx.inner_text() if wx.count() else ''
        check('27 °C' in t and 's/km plus lentes' in t and 'Vent fort' in t, f'weather: heat slows the paces, strong wind tip ({t[:80]})')
        if wx.count(): wx.scroll_into_view_if_needed(); pw.screenshot(path=f'{SHOTS}/flow-weather.png')
    else:
        check(wx.count() == 0, 'no weather for a run beyond tomorrow')
        print(f'INFO weather: next run not today or tomorrow ({label})')
    pw.close()

    # 1.33.0: a tune-up race inside the plan (5 km during a 10 km plan).
    pg.get_by_role('tab', name='Mon plan').click(); pg.wait_for_timeout(400)
    pg.locator('section[aria-label="Courses de préparation"]').get_by_role('button', name='Ajouter').first.click(); pg.wait_for_timeout(200)
    rd = (now + timedelta(days=10)).astimezone().strftime('%Y-%m-%d')
    pg.locator('input[type=date]').first.fill(rd)
    pg.get_by_role('textbox', name=re.compile('Nom')).fill('Jogging test') if pg.get_by_role('textbox', name=re.compile('Nom')).count() else pg.get_by_placeholder('Ex. Jogging de Louvain-la-Neuve').fill('Jogging test')
    pg.locator('section[aria-label="Courses de préparation"] .card').get_by_role('button', name='Ajouter').click(); pg.wait_for_timeout(1200)
    races = T['run_profile'][-1].get('races') or []
    check(len(races) == 1 and races[0]['km'] == 5 and races[0]['ymd'] == rd and races[0]['name'] == 'Jogging test', f'tune-up race saved ({races})')
    pg.get_by_role('button', name=re.compile('Voir le plan complet')).click(); pg.wait_for_timeout(300)
    body = pg.locator('main').inner_text()
    check('Jogging test' in body and 'estimation' in body, 'tune-up race shown in the plan and in the list')
    pg.screenshot(path=f'{SHOTS}/flow-course-race.png', full_page=True)

    # 1.35.0: a race of the plan run yesterday with no result: the app asks for the time.
    prof = T['run_profile'][-1]
    keep = {k: prof.get(k) for k in ('races', 'started_on')}
    yd = (now - timedelta(days=1)).astimezone().strftime('%Y-%m-%d')
    prof['started_on'] = (now - timedelta(days=21)).astimezone().strftime('%Y-%m-%d')
    prof['races'] = (prof.get('races') or []) + [{'ymd': yd, 'km': 5, 'name': 'Course d\'hier'}]
    pg.goto(BASE + '/'); pg.wait_for_timeout(1500)
    banner = pg.get_by_role('button', name=re.compile("Course d'hier : quel temps"))
    check(banner.count() == 1, 'home asks for the time of yesterday\'s race')
    pg.screenshot(path=f'{SHOTS}/flow-race-tolog-home.png')
    banner.click(); pg.wait_for_timeout(1200)
    card = pg.locator('[aria-label="Résultat de ta course"]')
    check(card.count() == 1, 'course screen asks for the race time')
    pg.screenshot(path=f'{SHOTS}/flow-race-tolog.png')
    card.get_by_role('button', name='Saisir mon temps').click(); pg.wait_for_timeout(400)
    form = pg.locator('section[aria-label="Résultat de la course"]')
    check(form.locator('input').first.input_value() == '5', 'race distance prefilled')
    form.locator('input').nth(1).fill('24:30')
    form.get_by_role('button', name='Bien').click()
    n_logs = len(T['run_logs'])
    form.get_by_role('button', name=re.compile('Enregistrer')).first.click(); pg.wait_for_timeout(1500)
    new = T['run_logs'][n_logs:]
    check(len(new) == 1 and new[0].get('session_key') == f'race-{yd}' and str(new[0].get('done_at', ''))[:10] in (yd, (now - timedelta(days=2)).strftime('%Y-%m-%d'), now.strftime('%Y-%m-%d')), f'race time saved on the race ({new[:1]})')
    check(pg.locator('[aria-label="Résultat de ta course"]').count() == 0, 'race card gone once the time is saved')
    prof.update(keep)

    # 1.37.0: running shoes, km per pair and a warning near the end of their life.
    pg.goto(BASE + '/course'); pg.wait_for_timeout(1200)
    pg.get_by_role('tab', name='Mes courses').click(); pg.wait_for_timeout(400)
    shoes = pg.locator('section[aria-label="Mes chaussures"]')
    shoes.get_by_role('button', name='Ajouter').first.click(); pg.wait_for_timeout(200)
    shoes.get_by_placeholder('Ex. Pegasus 41').fill('Pegasus test')
    shoes.locator('input').nth(1).fill('650')
    shoes.locator('.card').get_by_role('button', name='Ajouter').click(); pg.wait_for_timeout(1200)
    check(len(T['shoes']) == 1 and T['shoes'][0]['name'] == 'Pegasus test' and T['shoes'][0]['start_km'] == 650 and T['shoes'][0]['is_default'], f"shoes saved ({T['shoes']})")
    T['shoes'][0].setdefault('max_km', 700)
    pg.reload(); pg.wait_for_timeout(1200); pg.get_by_role('tab', name='Mes courses').click(); pg.wait_for_timeout(400)
    txt = pg.locator('section[aria-label="Mes chaussures"]').inner_text()
    check('650 km sur 700' in txt and 'à changer bientôt' in txt, 'shoes km and warning shown')
    pg.screenshot(path=f'{SHOTS}/flow-shoes.png', full_page=True)
    pg.goto(BASE + '/historique'); pg.wait_for_timeout(1200)
    pg.get_by_role('button', name=re.compile('Sortie du soir')).first.click(); pg.wait_for_timeout(1000)
    pg.locator('select[aria-label="Chaussures de cette course"]').select_option(label='Pegasus test'); pg.wait_for_timeout(1000)
    check(any(t == 'run_logs' and (b or {}).get('shoe_id') == T['shoes'][0]['id'] for t, i, b in patches), 'run tied to a pair of shoes')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)

    # 1.30.0: the profile is the athlete's space; settings moved to Réglages (the gear).
    pg.goto(BASE + '/profil'); pg.wait_for_timeout(1200)
    check(pg.locator('.stat-grid .stat').count() == 4, 'profile shows the month figures')
    check(pg.locator('.cal-grid .cal-d').count() >= 28, 'profile shows the month calendar')
    pg.get_by_role('link', name='Réglages').first.click(); pg.wait_for_timeout(800)
    check(pg.url.rstrip('/').endswith('/reglages'), 'gear opens Réglages')
    for label in ['Notification de fin de repos', "Garder l'écran allumé", 'Échauffement automatique', 'Ceinture de lest pour tractions et dips']:
        check(pg.get_by_role('switch', name=label).count() == 1, f'setting kept in Réglages: {label}')
    check(pg.get_by_role('button', name='Se déconnecter').count() == 1, 'sign out in Réglages')
    pg.get_by_role('link', name='Mon compte').click(); pg.wait_for_timeout(800)
    check(pg.get_by_role('button', name='Supprimer mon compte').count() == 1 and pg.get_by_role('button', name='Mot de passe').count() == 1, 'account page: password and deletion')
    pg.screenshot(path=f'{SHOTS}/flow-compte.png', full_page=True)
    # 1.15.0: beta code, feedback, /admin gone from the app.
    pg.goto(BASE + '/reglages'); pg.wait_for_timeout(1200)
    check(pg.get_by_role('button', name="J'ai un code d'invitation").count() == 1, 'profile offers the invitation code')
    check(pg.get_by_role('button', name="Conditions d'utilisation").count() == 1, 'terms of use linked from settings')
    pg.get_by_role('button', name="J'ai un code d'invitation").click(); pg.wait_for_timeout(300)
    pg.locator('.sheet input').fill('kad-test-0001'); pg.locator('.sheet').get_by_role('button', name='Valider').click(); pg.wait_for_timeout(1500)
    check('redeem_invite' in rpcs, 'beta code sent to the server')
    check(pg.get_by_text('Accès offert n° 7', exact=True).count() == 1, 'access badge shown after the code')
    pg.get_by_role('button', name='Donner mon avis').click(); pg.wait_for_timeout(300)
    pg.locator('.sheet textarea').fill('Test : tout marche.'); pg.locator('.sheet').get_by_role('button', name='Envoyer').click(); pg.wait_for_timeout(800)
    check(any(t == 'feedback' and m == 'POST' for m, t in writes) and T['feedback'][-1]['message'] == 'Test : tout marche.', 'feedback saved')
    pg.screenshot(path=f'{SHOTS}/flow-profil-beta.png', full_page=True)
    pg.goto(BASE + '/admin'); pg.wait_for_timeout(800)
    check(not pg.url.rstrip('/').endswith('/admin'), 'no /admin screen in the app any more')

    # 1.16.2: Progrès in three blocks, details folded.
    pg.goto(BASE + '/progres'); pg.wait_for_timeout(1200)
    body = pg.locator('main').inner_text()
    check('Cette semaine' in body and 'Un exercice' in body and 'Tes derniers records' in body, 'progress screen in three blocks')
    check(not re.search(r'\d,\d (épaules|triceps|biceps)', body.lower()), 'muscle sets shown as whole numbers')
    check(pg.locator('.section', has_text='Tes derniers records').locator('.list > div').count() <= 3, 'three latest records by default')
    # Run records: best efforts of the runs with a trace, a tap opens the run.
    rec = pg.locator('.section', has_text='Records course')
    check(rec.count() == 1 and rec.locator('.list > button').count() >= 3 and '5 km' in rec.inner_text(), 'run records listed in Progrès')
    rec.locator('.list > button', has_text='1 km').first.click(); pg.wait_for_timeout(800)
    check(pg.locator('.wsheet').count() == 1 and 'Sortie du soir' in pg.locator('.wsheet').inner_text(), 'run record opens its run')
    pg.screenshot(path=f'{SHOTS}/flow-run-records.png')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    rec.scroll_into_view_if_needed(); pg.screenshot(path=f'{SHOTS}/flow-run-records-list.png')
    pg.locator('.metric-pick').select_option('maxKg'); pg.wait_for_timeout(300)
    check('Charge max' in pg.locator('.metric-pick').evaluate("e => e.options[e.selectedIndex].text"), 'metric menu switches the chart')

    # 1.18.0: tapis and incline walking: guided session on the phone, saved with its D+.
    pg.close()
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.on('pageerror', lambda e: errors.append(f'tapis PAGEERR {e}'))
    pg.route(re.compile(r'.*supabase\.co/.*'), handle)
    pg.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', JSON.stringify({json.dumps(sess)}))")
    pg.clock.install()
    pg.goto(BASE + '/tapis'); pg.wait_for_timeout(1200)
    body = pg.locator('main').inner_text()
    check('12-3-30' in body and 'niveau 2' in body, 'tapis: templates listed, level raised after an easy session')
    check('Tes dernières séances' in body and '288 m D+' in body, 'tapis: history with D+')
    pg.get_by_role('button', name=re.compile('^12-3-30 · niveau')).click(); pg.wait_for_timeout(300)
    check('13 %' in pg.locator('main').inner_text(), 'tapis: next 12-3-30 at 13 %')
    pg.get_by_role('button', name='Démarrer sur le téléphone').click(); pg.wait_for_timeout(500)
    dlg = pg.get_by_role('dialog')
    check('Règle le tapis' in dlg.inner_text(), 'tapis: timer tells how to set the tapis')
    pg.get_by_role('button', name='Pente plus').click(); pg.wait_for_timeout(200)
    pg.clock.fast_forward('05:00'); pg.wait_for_timeout(500)
    check('13,5 %' in dlg.inner_text(), 'tapis: incline changed by hand')
    pg.screenshot(path=f'{SHOTS}/flow-tapis-timer.png')
    pg.get_by_role('button', name='Terminer').click(); pg.wait_for_timeout(300)
    pg.locator('.sheet').get_by_role('button', name='Terminer').click(); pg.wait_for_timeout(500)
    pg.get_by_role('button', name='Facile', exact=True).click()
    pg.screenshot(path=f'{SHOTS}/flow-tapis-end.png', full_page=True)
    pg.get_by_role('button', name='Enregistrer', exact=True).click(); pg.wait_for_timeout(1000)
    w = T['run_logs'][-1]
    check(w.get('activity') == 'incline_walk' and w.get('session_key') == 'tpl:12-3-30' and (w.get('elevation_m') or 0) > 0 and w.get('calories', 0) > 0, f"tapis: walk saved with D+ ({w.get('elevation_m')} m, {w.get('distance_km')} km, {w.get('calories')} kcal)")
    pg.goto(BASE + '/course'); pg.wait_for_timeout(1000)
    check(pg.get_by_role('link', name=re.compile('Tapis et marche inclinée')).count() == 1, 'course links to the tapis screen')

    # 1.19.0: friends' feed: bravo, comment, accept a request, share a session.
    pg.goto(BASE + '/amis'); pg.wait_for_timeout(1500)
    # App Store 1.2: terms of use accepted once before entering the feed.
    if not sess['user']['user_metadata'].get('terms_at'):
        check(pg.get_by_role('button', name="J'accepte les conditions").count() == 1, 'feed asks to accept the terms first')
        pg.screenshot(path=f'{SHOTS}/flow-amis-conditions.png', full_page=True)
        pg.get_by_role('button', name="J'accepte les conditions").click(); pg.wait_for_timeout(1200)
        check(bool(sess['user']['user_metadata'].get('terms_at')), 'terms acceptance saved on the account')
    body = pg.locator('main').inner_text()
    check('Fractionné 4 × 6 min' in body and 'Allure tenue' in body, "feed shows a friend's run")
    check(pg.locator('nav a[href="/amis"]').count() == 1 and pg.locator('nav a[href="/exercices"]').count() == 0, 'Amis tab replaces Exercices in the tab bar')
    pg.get_by_role('button', name=re.compile('^Bravo')).first.click(); pg.wait_for_timeout(500)
    check(('POST', 'reactions') in writes, 'bravo saved')
    pg.screenshot(path=f'{SHOTS}/flow-amis-fil.png', full_page=True)
    pg.get_by_role('button', name=re.compile('^Commentaires')).first.click(); pg.wait_for_timeout(800)
    check('Dernier effort à fond' in pg.get_by_role('dialog').inner_text(), 'comments shown')
    pg.get_by_label('Ton commentaire').fill('Bravo !'); pg.get_by_role('button', name='Envoyer').click(); pg.wait_for_timeout(600)
    check(('POST', 'comments') in writes, 'comment saved')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    pg.goto(BASE + '/amis/gerer'); pg.wait_for_timeout(1500)
    check('KIL12345' in pg.locator('main').inner_text(), 'invite code shown')
    pg.get_by_role('button', name='Accepter').click(); pg.wait_for_timeout(800)
    check('respond_friend' in rpcs, 'friend request accepted')
    pg.screenshot(path=f'{SHOTS}/flow-amis-gerer.png', full_page=True)
    pg.goto(BASE + '/historique'); pg.wait_for_timeout(1200)
    pg.get_by_role('button', name=re.compile('Pecs du lundi')).first.click(); pg.wait_for_timeout(500)
    pg.get_by_role('button', name='Partager avec mes amis').click(); pg.wait_for_timeout(800)
    pg.screenshot(path=f'{SHOTS}/flow-amis-partage.png')
    pg.get_by_role('button', name='Publier pour mes amis').click(); pg.wait_for_timeout(800)
    post = T['posts'][-1]
    check(post.get('kind') == 'gym' and post['stats'].get('sets', 0) > 0 and post['stats'].get('exercises'), 'gym session published with its numbers')

    # 1.26.0: fixed coach programmes. Choosing one creates its routines, the home screen follows it.
    n_r = len(T['routines'])
    pg.goto(BASE + '/programmes'); pg.wait_for_timeout(1200)
    check(pg.locator('section.card').count() == 5, f'five programmes offered ({pg.locator("section.card").count()})')
    sw = pg.evaluate('document.documentElement.scrollWidth')
    check(sw <= 390, f'programmes screen fits the width ({sw})')
    pg.get_by_role('button', name='Haut / bas 4 jours').click(); pg.wait_for_timeout(300)
    check(pg.get_by_text('Squat (barre)').count() > 0 and pg.get_by_text('3 × 5-8 · 2 reps en réserve').count() > 0, 'programme detail with sets, reps and RIR')
    pg.screenshot(path=f'{SHOTS}/flow-programmes.png', full_page=True)
    pg.locator('section.card', has_text='Haut / bas 4 jours').get_by_role('button', name='Choisir ce programme').click(); pg.wait_for_timeout(1500)
    check(len(T['routines']) == n_r + 4 and sess['user']['user_metadata'].get('program', {}).get('id') == 'ul4', f'programme chosen: 4 routines and saved on the account ({len(T["routines"]) - n_r})')
    check(any(e.get('target', {}).get('reps') == '5-8' for r in T['routines'] for e in r.get('exercises', [])), 'routines carry the targets')
    home = pg.locator('main').inner_text()
    check("Aujourd'hui" in home and 'Haut / bas 4 jours' in home, 'home shows the day and the programme')
    pg.screenshot(path=f'{SHOTS}/flow-home-programme.png', full_page=True)

    # 1.32.0: run detail, Strava style: trace, splits per km, curves, zones, best efforts.
    pg.goto(BASE + '/historique'); pg.wait_for_timeout(1200)
    pg.get_by_role('button', name=re.compile('Sortie du soir')).first.click(); pg.wait_for_timeout(1200)
    sheet = pg.locator('.wsheet')
    txt = sheet.inner_text()
    check(sheet.locator('.rd-map path').count() == 2, 'run detail: GPS trace drawn')
    check(sheet.locator('.rd-splits > div:not(.rd-sh)').count() == 6, f'run detail: 6 splits per km ({sheet.locator(".rd-splits > div:not(.rd-sh)").count()})')
    check(all(k in txt for k in ['Temps au km', 'Allure', 'Fréquence cardiaque', 'Zones de fréquence cardiaque', 'Altitude', 'Meilleurs efforts', 'Le coach']), 'run detail: all sections')
    check('6:41' in txt and 'Record' in txt, 'run detail: first km pace and a best effort record')
    check(sheet.locator('.rd-chart').count() == 3, 'run detail: pace, heart rate and altitude curves')
    sw = pg.evaluate('document.querySelector(".wsheet").scrollWidth <= document.querySelector(".wsheet").clientWidth')
    check(sw, 'run detail fits the sheet width')
    pg.wait_for_timeout(600)
    rt = sheet.locator('[aria-label="Ce parcours"]')
    check(rt.count() == 1 and 'Couru 2 fois' in rt.inner_text() and 'plus rapide' in rt.inner_text(), 'run detail: same route found with its rank')
    pg.screenshot(path=f'{SHOTS}/flow-run-detail.png', full_page=False)
    sheet.evaluate('e => e.scrollTo(0, 700)'); pg.wait_for_timeout(200); pg.screenshot(path=f'{SHOTS}/flow-run-detail-2.png')
    sheet.evaluate('e => e.scrollTo(0, 1400)'); pg.wait_for_timeout(200); pg.screenshot(path=f'{SHOTS}/flow-run-detail-3.png')
    sheet.evaluate('e => e.scrollTo(0, 2100)'); pg.wait_for_timeout(200); pg.screenshot(path=f'{SHOTS}/flow-run-detail-4.png')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    pg.get_by_role('button', name=re.compile('Course 3')).first.click(); pg.wait_for_timeout(800)
    check(pg.get_by_text('Tracé, temps au km et fréquence cardiaque').count() == 1, 'run without detail invites to re-import')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)

    # 1.32.0: Strava archive with its .gpx files: a new run comes with its detail, an old one is completed.
    gpx = open(os.path.join(os.path.dirname(__file__), 'fixtures', 'run.gpx')).read()
    r8 = datetime.fromisoformat(runs[8]['done_at']).astimezone(timezone.utc)
    newd = now - timedelta(days=2)
    fmt = lambda d: d.strftime('%b %d, %Y, %I:%M:%S %p')
    csv = 'Activity ID,Activity Date,Activity Name,Activity Type,Elapsed Time,Distance,Filename\n'
    csv += f'1,"{fmt(newd)}",Footing GPX,Run,2146,5.2,activities/1.gpx\n2,"{fmt(r8)}",Course 8,Run,2960,8,activities/2.gpx\n3,"{fmt(newd - timedelta(days=1))}",Vélo,Ride,3600,30,activities/3.gpx\n'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr('activities.csv', csv); z.writestr('activities/1.gpx', gpx); z.writestr('activities/2.gpx', gpx); z.writestr('activities/3.gpx', gpx)
    n_runs = len(T['run_logs'])
    pg.goto(BASE + '/reglages'); pg.wait_for_timeout(1200)
    with pg.expect_file_chooser() as fc:
        pg.get_by_role('button', name=re.compile('^Strava')).click()
    fc.value.set_files(files=[{'name': 'export_strava.zip', 'mimeType': 'application/zip', 'buffer': buf.getvalue()}])
    pg.wait_for_timeout(800)
    if pg.get_by_role('button', name="J'accepte").count(): pg.get_by_role('button', name="J'accepte").click()
    pg.wait_for_timeout(2500)
    new = [r for r in T['run_logs'][n_runs:] if r.get('notes') == 'Footing GPX']
    check(len(new) == 1 and new[0].get('stats', {}).get('km') and new[0].get('track', {}).get('lat'), 'strava zip: new run imported with trace and splits')
    check(any(t == 'run_logs' and i == 'r8' and (b or {}).get('stats') for t, i, b in patches), 'strava zip: run already logged completed with its detail')
    check(not any(r.get('notes') == 'Vélo' for r in T['run_logs']), 'strava zip: rides ignored')
    check('complétée' in pg.locator('main').inner_text(), 'strava zip: status says a run was completed')

    # Sign-up form (logged out).
    lo = b.new_page(viewport={'width': 390, 'height': 844})
    lo.on('pageerror', lambda e: errors.append(f'login PAGEERR {e}'))
    lo.route(re.compile(r'.*supabase\.co/.*'), handle)
    lo.goto(BASE + '/'); lo.wait_for_timeout(1000)
    lo.get_by_role('button', name='Pas encore de compte ? Créer un compte').click(); lo.wait_for_timeout(200)
    check(lo.get_by_text("Code d'invitation (facultatif)").count() == 1, 'sign-up form with invitation code')
    check(lo.locator('a[href$="/conditions.html"]').count() == 1, 'sign-up links the terms of use')
    check('bêta' not in lo.locator('body').inner_text().lower(), 'no "bêta" wording on the sign-up screen')
    lo.screenshot(path=f'{SHOTS}/flow-signup.png')
    b.close()

for e in errors: print('ERR  ' + e)
print(f'{len(fails)} failure(s), {len(errors)} console/page error(s)')
sys.exit(1 if fails or errors else 0)

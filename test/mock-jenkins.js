// 测试用 mock Jenkins：Basic Auth + cookie 会话 + 绑定会话的 CSRF crumb + 常用 REST 端点
import http from 'node:http';

const USER = 'alice';
const TOKEN = 'test-token-123';
const AUTH = 'Basic ' + Buffer.from(`${USER}:${TOKEN}`).toString('base64');
const AUTH_HTML =
  "<html><head><meta http-equiv='refresh' content='1;url=/login?from=%2F'/></head><body>Authentication required</body></html>";

export function startMockJenkins() {
  const state = { queueSeq: 100, sessSeq: 0, buildsByJob: new Map(), queueItems: new Map() };
  let port = 0;

  const send = (res, status, body, headers) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...(headers || {}) });
    res.end(body == null ? '' : body);
  };
  const sendJson = (res, obj) => send(res, 200, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8' });

  const jobList = () => [
    { name: 'demo-app', color: 'blue', _class: 'hudson.model.FreeStyleProject', url: `http://127.0.0.1:${port}/job/demo-app/` },
    { name: 'param-job', color: 'blue', _class: 'hudson.model.FreeStyleProject', url: `http://127.0.0.1:${port}/job/param-job/` },
    { name: 'failed-job', color: 'red_anime', _class: 'hudson.model.FreeStyleProject', url: `http://127.0.0.1:${port}/job/failed-job/` },
    { name: 'long-job', color: 'blue', _class: 'hudson.model.FreeStyleProject', url: `http://127.0.0.1:${port}/job/long-job/` },
    {
      name: 'folder-a',
      color: null,
      _class: 'com.cloudbees.hudson.plugins.folder.Folder',
      url: `http://127.0.0.1:${port}/job/folder-a/`,
      jobs: [
        { name: 'build-job', color: 'yellow', _class: 'org.jenkinsci.plugins.workflow.job.WorkflowJob', url: `http://127.0.0.1:${port}/job/folder-a/job/build-job/` },
        {
          name: 'sub',
          color: null,
          _class: 'com.cloudbees.hudson.plugins.folder.Folder',
          url: `http://127.0.0.1:${port}/job/folder-a/job/sub/`,
          jobs: [{ name: 'deep-job', color: 'grey', _class: 'hudson.model.FreeStyleProject', url: `http://127.0.0.1:${port}/job/folder-a/job/sub/job/deep-job/` }],
        },
      ],
    },
  ];

  const JOB_NAMES = ['demo-app', 'param-job', 'failed-job', 'long-job', 'folder-a/build-job', 'folder-a/sub/deep-job'];

  const parseJobPath = (pathname) => {
    const parts = pathname.split('/').filter(Boolean);
    const names = [];
    let i = 0;
    while (i + 1 < parts.length && parts[i] === 'job') {
      names.push(decodeURIComponent(parts[i + 1]));
      i += 2;
    }
    return { name: names.join('/'), rest: '/' + parts.slice(i).join('/') };
  };

  const getBuilds = (job) => {
    if (!state.buildsByJob.has(job)) state.buildsByJob.set(job, []);
    return state.buildsByJob.get(job);
  };

  const tick = (b) => {
    if (b.building && Date.now() >= b.finishAt) {
      b.building = false;
      b.result = b.job === 'failed-job' ? 'FAILURE' : 'SUCCESS';
    }
    return b;
  };

  const buildJson = (b) => {
    tick(b);
    const base = `http://127.0.0.1:${port}/job/${b.job.split('/').join('/job/')}/${b.number}/`;
    return {
      number: b.number,
      building: b.building,
      result: b.building ? null : b.result,
      duration: b.building ? 0 : b.duration,
      estimatedDuration: b.duration,
      timestamp: b.timestamp,
      url: base,
      displayName: '#' + b.number,
      fullDisplayName: `${b.job} #${b.number}`,
    };
  };

  const trigger = (job, params) => {
    const builds = getBuilds(job);
    const number = builds.length + 1;
    builds.push({
      job,
      number,
      building: true,
      result: null,
      finishAt: Date.now() + (job === 'long-job' ? 60000 : 1500),
      timestamp: Date.now(),
      duration: 8000,
      params: params || {},
      text: `Started by user alice\nRunning ${job} #${number}\nstep 1...\nFinished: ${job === 'failed-job' ? 'FAILURE' : 'SUCCESS'}\n`,
    });
    const id = ++state.queueSeq;
    state.queueItems.set(id, { id, job, number, polls: 0 });
    return id;
  };

  const getCookieSid = (req) => {
    const m = (req.headers.cookie || '').match(/JSESSIONID=([^;]+)/);
    return m ? m[1] : null;
  };

  const handle = (req, res, u, body) => {
    const p = u.pathname;

    if (req.headers.authorization !== AUTH) {
      return send(res, 403, AUTH_HTML, { 'Content-Type': 'text/html; charset=utf-8' });
    }

    let sid = getCookieSid(req);
    if (!sid) {
      sid = 'mock-' + ++state.sessSeq;
      res.setHeader('Set-Cookie', `JSESSIONID=${sid}; Path=/; HttpOnly`);
    }

    if (p === '/crumbIssuer/api/json' && req.method === 'GET') {
      return sendJson(res, { crumb: 'crumb-' + sid, crumbRequestField: 'Jenkins-Crumb' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.headers['jenkins-crumb'] !== 'crumb-' + sid) return send(res, 403, 'No valid crumb was included in the request');
    }
    if (p === '/whoAmI/api/json') {
      return sendJson(res, {
        _class: 'hudson.security.WhoAmI',
        anonymous: false,
        authenticated: true,
        authorities: ['authenticated', 'hudson.model.Hudson$Administrator'],
        name: USER,
      });
    }
    if (p === '/api/json') return sendJson(res, { _class: 'hudson.model.Hudson', jobs: jobList() });
    if (p === '/queue/api/json') {
      const items = [...state.queueItems.values()].map((it) => ({
        id: it.id,
        why: 'Waiting for next available executor',
        blocked: false,
        buildableIn: 0,
        stuck: false,
        inQueueSince: Date.now(),
        task: { name: it.job, url: `http://127.0.0.1:${port}/job/${it.job}` },
      }));
      return sendJson(res, { items });
    }
    let m = p.match(/^\/queue\/item\/(\d+)\/api\/json$/);
    if (m) {
      const it = state.queueItems.get(Number(m[1]));
      if (!it) return send(res, 404, 'not found');
      it.polls++;
      if (it.polls < 2) return sendJson(res, { id: it.id, why: 'Waiting for next available executor', cancelled: false, executable: null });
      const url = `http://127.0.0.1:${port}/job/${it.job.split('/').join('/job/')}/${it.number}/`;
      return sendJson(res, { id: it.id, why: null, cancelled: false, executable: { number: it.number, url } });
    }

    if (p.startsWith('/job/')) {
      const jp = parseJobPath(p);
      const job = jp.name;
      const rest = jp.rest;
      if (!JOB_NAMES.includes(job)) return send(res, 404, '<html><body><h1>404 Not Found</h1></body></html>', { 'Content-Type': 'text/html' });

      if (rest === '/build' && req.method === 'POST') {
        if (job === 'param-job') return send(res, 400, 'This build requires parameters: env, note');
        const id = trigger(job, {});
        return send(res, 201, '', { Location: `http://127.0.0.1:${port}/queue/item/${id}/` });
      }
      if (rest === '/buildWithParameters' && req.method === 'POST') {
        const params = {};
        for (const kv of body.split('&')) {
          if (!kv) continue;
          const i = kv.indexOf('=');
          params[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
        }
        const id = trigger(job, params);
        return send(res, 201, '', { Location: `http://127.0.0.1:${port}/queue/item/${id}/` });
      }
      if (rest === '/api/json' && req.method === 'GET') {
        const tree = u.searchParams.get('tree') || '';
        if (tree.includes('nextBuildNumber')) {
          const builds = getBuilds(job);
          return sendJson(res, {
            name: job.split('/').pop(),
            fullName: job,
            displayName: job.split('/').pop(),
            url: `http://127.0.0.1:${port}/job/${job.split('/').join('/job/')}/`,
            color: 'blue',
            description: 'Demo job ' + job,
            buildable: true,
            inQueue: false,
            nextBuildNumber: builds.length + 1,
            lastBuild: builds.length ? buildJson(builds[builds.length - 1]) : null,
            lastSuccessfulBuild: builds.length ? { number: builds.length, result: 'SUCCESS' } : null,
            lastFailedBuild: null,
            property: job === 'param-job' ? [{ parameterDefinitions: [{ name: 'env', type: 'ChoiceParameterDefinition' }, { name: 'note', type: 'StringParameterDefinition' }] }] : [{}],
            builds: builds
              .slice()
              .reverse()
              .map((b) => ({
                number: b.number,
                result: b.building ? null : b.result,
                building: b.building,
                timestamp: b.timestamp,
                duration: b.building ? 0 : b.duration,
                url: `http://127.0.0.1:${port}/job/${job.split('/').join('/job/')}/${b.number}/`,
              })),
          });
        }
        if (tree.includes('parameterDefinitions')) {
          if (job !== 'param-job') return sendJson(res, { property: [{}] });
          return sendJson(res, {
            property: [
              {
                _class: 'hudson.model.ParametersDefinitionProperty',
                parameterDefinitions: [
                  { name: 'env', type: 'ChoiceParameterDefinition', description: 'Target environment', choices: ['test', 'prod'], defaultParameterValue: { value: 'test' } },
                  { name: 'note', type: 'StringParameterDefinition', description: 'Free text note', defaultParameterValue: { value: 'hello world' } },
                ],
              },
            ],
          });
        }
        return sendJson(res, { name: job.split('/').pop(), color: 'blue' });
      }
      m = rest.match(/^\/lastBuild\/api\/json$/);
      if (m) {
        const bs = getBuilds(job);
        if (!bs.length) return send(res, 404, 'no build');
        return sendJson(res, buildJson(bs[bs.length - 1]));
      }
      m = rest.match(/^\/(\d+)\/api\/json$/);
      if (m) {
        const b = getBuilds(job)[Number(m[1]) - 1];
        if (!b) return send(res, 404, 'no build');
        return sendJson(res, buildJson(b));
      }
      m = rest.match(/^\/(\d+)\/consoleText$/);
      if (m) {
        const b = getBuilds(job)[Number(m[1]) - 1];
        if (!b) return send(res, 404, 'no build');
        return send(res, 200, b.text, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      m = rest.match(/^\/(\d+)\/logText\/progressiveText$/);
      if (m) {
        const b = getBuilds(job)[Number(m[1]) - 1];
        if (!b) return send(res, 404, 'no build');
        tick(b);
        const start = parseInt(u.searchParams.get('start') || '0', 10);
        const chunk = b.text.slice(start);
        const h = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Text-Size': String(b.text.length) };
        if (b.building) h['X-More-Data'] = 'true';
        return send(res, 200, chunk, h);
      }
      m = rest.match(/^\/(\d+)\/stop$/);
      if (m && req.method === 'POST') {
        const b = getBuilds(job)[Number(m[1]) - 1];
        if (!b) return send(res, 404, 'no build');
        b.building = false;
        b.result = 'ABORTED';
        return send(res, 302, '', { Location: `http://127.0.0.1:${port}/job/${job.split('/').join('/job/')}/${b.number}/` });
      }
    }
    return send(res, 404, '<html><body><h1>404 Not Found</h1></body></html>', { 'Content-Type': 'text/html' });
  };

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      try {
        handle(req, res, new URL(req.url, `http://127.0.0.1:${port}`), body);
      } catch (e) {
        send(res, 500, 'mock error: ' + e.message);
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        state,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}
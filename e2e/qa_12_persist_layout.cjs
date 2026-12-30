/**
 * M 持久化（关闭浏览器重开）/ 运行时与网络错误汇总 / 移动与桌面无横向溢出
 * N 路由健壮性（未知路由回退、不存在资源空态、二级页返回按钮）
 * 运行：node e2e/qa_12_persist_layout.cjs
 */
const fs = require('fs');
const L = require('./qa_lib.cjs');

/* v1.7 兼容（PRD §6 清单 / ARCH §13.2）：旧脚本按「URL 参数即全部选择 / 无 UI 记忆」断言。
   uiMemory 读顺序 = localStorage → 进程内镜像（mirror）→ 默认；同会话内只删 localStorage 不会清掉 mirror，
   因此这里把 medexam.ui.* 改写成「中性记忆」（practice: 全章/全题型/顺序；bankDetail/scroll/wrong: {}），
   等价于旧版「无记忆」基线，且对同一 JS 上下文立即生效。 */
(() => {
  if (typeof L === 'undefined' || !L || typeof L.go !== 'function' || L.go.__v17ui) return;
  const raw = L.go.bind(L);
  const wrapped = async (page, hash, waitMs) => {
    try {
      if (page && !page.isClosed()) {
        await page.evaluate(() => {
          try {
            const ls = window.localStorage;
            const keys = [];
            for (let i = 0; i < (ls.length || 0); i += 1) keys.push(ls.key(i));
            for (const k of keys) {
              if (!k || !k.startsWith('medexam.ui.')) continue;
              if (k.startsWith('medexam.ui.practice.')) {
                ls.setItem(k, '{"chapters":[],"types":[],"mode":"seq"}');
              } else if (k.startsWith('medexam.ui.bankDetail.')) {
                ls.setItem(k, '{}');
              } else if (k === 'medexam.ui.wrong' || k === 'medexam.ui.scroll') {
                ls.setItem(k, '{}');
              } else {
                ls.removeItem(k);
              }
            }
          } catch (e) { /* ignore */ }
        });
      }
    } catch (e) { /* ignore */ }
    return raw(page, hash, waitMs);
  };
  wrapped.__v17ui = true;
  L.go = wrapped;
})();


const sleep = L.sleep;
const mainText = async (page) => (await page.locator('main').innerText()).replace(/\n/g, ' ');

function num(re, text) {
  const m = re.exec(text);
  return m ? Number(m[1]) : -1;
}

async function overflowInfo(page) {
  return page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    bodyScrollW: document.body.scrollWidth,
    innerW: window.innerWidth,
  }));
}

(async () => {
  let { ctx, page, logs } = await L.open();
  const logsFirst = logs;
  const R = L.recorder('qa_12_persist_layout');
  const extra = { console: [], pageerror: [], http: [] };
  const attach = (p) => {
    p.on('console', (m) => {
      if (m.type() === 'error') {
        const u = (m.location() && m.location().url) || '';
        extra.console.push(`${m.text()} @ ${u}`);
      }
    });
    p.on('pageerror', (e) => extra.pageerror.push(String(e && e.message ? e.message : e)));
    p.on('response', (r) => {
      if (r.status() >= 400) extra.http.push(`${r.status()} ${r.url()}`);
    });
  };
  attach(page);

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    await L.go(page, '/banks', 800);

    // ================= N 路由健壮性 =================
    await page.goto(`${L.BASE}/#/definitely-not-a-route`, { waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(900);
    let t = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok(
      'N 访问未知路由 /#/definitely-not-a-route 回退到首页（URL 归位 + 首页内容渲染）',
      /#\/?$/.test(page.url()) && /今日已答/.test(t),
      `url=${page.url()} text=${t.slice(0, 120)}`,
    );
    await L.shot(page, 'n01-unknown-route-home');

    await L.go(page, '/bank/not-exist-bank-id', 900);
    t = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok('N 打开不存在的题库显示「题库不存在」空态与「返回题库列表」', /题库不存在/.test(t) && /返回题库列表/.test(t), t.slice(0, 200));
    await L.clickBtn(page, '返回题库列表', { wait: 1000 });
    R.ok('N 空态「返回题库列表」按钮回到 /banks', /#\/banks/.test(page.url()), page.url());

    await L.go(page, '/practice/not-exist-bank-id?mode=seq', 900);
    t = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok('N 不存在的题库进入练习设置显示「题库不存在或已删除」', /题库不存在或已删除/.test(t), t.slice(0, 200));

    await L.go(page, '/quiz/not-exist-session-id', 900);
    t = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok('N 打开不存在的练习会话显示「练习记录不存在」', /练习记录不存在/.test(t), t.slice(0, 200));

    await L.go(page, '/exam-result/not-exist-session-id', 900);
    t = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok('N 打开不存在的模拟考成绩显示「未找到该模拟考记录」', /未找到该模拟考记录/.test(t), t.slice(0, 200));

    await L.go(page, '/review/builtin-neike/not-exist-qno', 900);
    t = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok('N 打开不存在的题目回顾显示「题目不存在」', /题目不存在/.test(t), t.slice(0, 200));

    // 二级页返回按钮
    const backCases = [
      ['/bank/builtin-neike', '/banks', /内科学/],
      ['/practice/builtin-neike?mode=seq', '/bank/builtin-neike', /当前范围/],
      ['/stats', '/profile', /学习统计/],
      ['/settings', '/profile', /设置/],
      ['/import', '/profile', /导入题库/],
      ['/favorites', '/profile', /收藏夹/],
      ['/review/builtin-neike/nk-01-04-A1-001', '/profile', /题目回顾/],
    ];
    for (const [route, expectBack, pageRe] of backCases) {
      await L.go(page, '/profile', 800);
      await L.go(page, route, 900);
      const txt = (await L.bodyText(page)).replace(/\n/g, ' ');
      const backBtn = page.getByRole('button', { name: '返回' }).first();
      const hasBack = (await backBtn.count()) > 0;
      const okText = pageRe.test(txt);
      if (hasBack) {
        await backBtn.click();
        await sleep(800);
      }
      const backUrl = page.url();
      R.ok(
        `N 二级页 ${route} 有返回按钮并回到 ${expectBack}`,
        hasBack && okText && backUrl.includes('#' + expectBack),
        `hasBack=${hasBack} textOk=${okText} url=${backUrl}`,
      );
    }

    // ================= M1 运行时 / 网络错误遍历 =================
    extra.console.length = 0;
    extra.pageerror.length = 0;
    extra.http.length = 0;
    const sweep = [
      '/',
      '/banks',
      '/bank/builtin-neike',
      '/practice/builtin-neike?mode=seq',
      '/wrong',
      '/favorites',
      '/stats',
      '/import',
      '/profile',
      '/settings',
      '/review/builtin-neike/nk-01-04-A1-001',
    ];
    for (const r of sweep) {
      await L.go(page, r, 700);
      await sleep(400);
    }
    const badConsole = extra.console.filter((x) => !/favicon\.ico|Failed to load resource: the server responded with a status of 404 \(Not Found\) @ .*\/$/.test(x));
    const badHttp = extra.http.filter((x) => !/favicon\.ico/.test(x));
    R.info(
      `路由遍历日志: console=${extra.console.length} pageerror=${extra.pageerror.length} http>=400=${extra.http.length} :: ` +
        JSON.stringify({ console: extra.console.slice(0, 5), http: extra.http.slice(0, 5) }),
    );
    R.ok('M 遍历 11 个主要路由无未捕获 JS 异常（pageerror = 0）', extra.pageerror.length === 0, extra.pageerror.slice(0, 3).join(' | '));
    R.ok('M 遍历主要路由无非 favicon 的 console.error', badConsole.length === 0, badConsole.slice(0, 3).join(' | '));
    R.ok('M 遍历主要路由无非 favicon 的 HTTP >= 400 响应', badHttp.length === 0, badHttp.slice(0, 3).join(' | '));

    // ================= M2 全局错误日志汇总 =================
    const logPath = L.ERRLOG;
    const lines = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean) : [];
    const pageErrLines = lines.filter((l) => l.includes('[pageerror]'));
    const otherLines = lines.filter((l) => !/favicon/.test(l) && !/Failed to load resource: the server responded with a status of 404/.test(l));
    R.info(`全局错误日志 ${logPath}: ${lines.length} 行 :: ${lines.slice(0, 6).join(' || ')}`);
    R.ok('M 全量脚本运行期间 .qa-errors.log 无 pageerror 记录', pageErrLines.length === 0, pageErrLines.slice(0, 3).join(' | '));
    R.ok(
      'M 全量脚本运行期间错误日志仅含 favicon.ico 404（无其他 console.error / HTTP 错误）',
      otherLines.length === 0,
      otherLines.slice(0, 5).join(' | '),
    );

    // ================= M3 移动端 390x844 无横向溢出 =================
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileRoutes = [
      ['/', /今日已答/],
      ['/banks', /共 \d+ 个题库/],
      ['/bank/builtin-neike', /共 8678 题/],
      ['/practice/builtin-neike?mode=seq', /当前范围/],
      ['/wrong', /错题本/],
      ['/favorites', /收藏夹/],
      ['/stats', /学习统计/],
      ['/import', /选择文件/],
      ['/profile', /备份学习数据/],
      ['/settings', /字号|设置/],
      ['/review/builtin-neike/nk-01-04-A1-001', /题目回顾/],
    ];
    const overflows = [];
    for (const [r, re] of mobileRoutes) {
      await L.go(page, r, 800);
      await L.waitText(page, re, 15000);
      await sleep(400);
      const m = await overflowInfo(page);
      if (m.scrollW > m.innerW + 1 || m.bodyScrollW > m.innerW + 1) {
        overflows.push(`${r}: scrollW=${m.scrollW} bodyScrollW=${m.bodyScrollW} innerW=${m.innerW}`);
      }
    }
    R.ok(
      'M 移动端 390px：11 个页面均无横向溢出（scrollWidth <= innerWidth + 1）',
      overflows.length === 0,
      overflows.join(' | '),
    );
    await L.go(page, '/stats', 800);
    await L.waitText(page, /学习统计/, 15000);
    await sleep(500);
    await L.shot(page, 'm01-mobile-stats');

    // 答题页 + 答题卡（慢阻肺章节 114 题）
    const ch = '呼吸系统疾病 / 慢性支气管炎和慢阻肺';
    await L.go(page, `/practice/builtin-neike?chapter=${encodeURIComponent(ch)}&mode=seq`, 1000);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1800 });
    await L.waitText(page, /第\s*\d+\s*\/\s*114\s*题/, 25000);
    let mq = await overflowInfo(page);
    R.ok(
      'M 答题页（390px）无横向溢出',
      mq.scrollW <= mq.innerW + 1 && mq.bodyScrollW <= mq.innerW + 1,
      JSON.stringify(mq),
    );
    await L.clickBtn(page, '答题卡', { wait: 800 });
    const dlgM = await page
      .locator('[role="dialog"]')
      .last()
      .evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    R.ok('M 答题卡弹层内容不超出自身宽度（无横向滚动）', dlgM.sw <= dlgM.cw + 1, JSON.stringify(dlgM));
    await L.shot(page, 'm02-mobile-answer-sheet');
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '关闭' }).click();
    await sleep(400);

    // ================= M4 桌面 1280x800 外壳限宽 =================
    await page.setViewportSize({ width: 1280, height: 800 });
    const deskBad = [];
    for (const r of ['/', '/banks', '/stats', '/import']) {
      await L.go(page, r, 800);
      await sleep(600);
      const info = await page.evaluate(() => {
        const el = [...document.querySelectorAll('div')].find(
          (d) => typeof d.className === 'string' && d.className.includes('max-w-[480px]'),
        );
        const rect = el ? el.getBoundingClientRect() : null;
        return {
          hasShell: !!el,
          w: rect ? Math.round(rect.width) : -1,
          left: rect ? Math.round(rect.left) : -1,
          innerW: window.innerWidth,
          scrollW: document.documentElement.scrollWidth,
        };
      });
      const centered = Math.abs(info.left - (1280 - info.w) / 2) <= 2;
      if (!info.hasShell || info.w > 481 || info.scrollW > info.innerW + 1 || !centered) {
        deskBad.push(`${r}: ${JSON.stringify(info)}`);
      }
    }
    R.ok(
      'M 桌面 1280x800：外壳宽度 <= 480px 且水平居中，无横向溢出（首页/题库/统计/导入）',
      deskBad.length === 0,
      deskBad.join(' | '),
    );
    await L.go(page, '/', 800);
    await sleep(700);
    await L.shot(page, 'm04-desktop-home');
    await L.go(page, '/stats', 800);
    await sleep(700);
    await L.shot(page, 'm05-desktop-stats');
    await page.setViewportSize({ width: 390, height: 844 });

    // ================= M5 关闭浏览器重开：IndexedDB 持久化 =================
    await L.go(page, '/', 900);
    await L.waitText(page, /累计已答/, 15000);
    await sleep(500);
    const homeBefore = (await L.bodyText(page)).replace(/\n/g, ' ');
    const totalBefore = num(/累计已答\s*(\d+)/, homeBefore);
    const banksBefore = (await L.idbAll(page, 'banks')).length;
    const sjBefore = await L.idbCount(page, 'progress', 'bankId', 'builtin-shenjing');
    R.info(`重开前: 累计已答=${totalBefore} banks=${banksBefore} 神经病学 progress=${sjBefore}`);
    R.ok('M 重开前首页累计已答 > 0', totalBefore > 0, `累计已答=${totalBefore}`);

    await ctx.close();
    await sleep(1800);
    const reopened = await L.open();
    ctx = reopened.ctx;
    page = reopened.page;
    logs = reopened.logs;
    // 重开后先导航到首页（新开的 page 可能是 about:blank）
    await L.go(page, '/', 1200);
    await L.waitText(page, /累计已答/, 15000);
    await sleep(500);
    const homeAfter = (await L.bodyText(page)).replace(/\n/g, ' ');
    const totalAfter = num(/累计已答\s*(\d+)/, homeAfter);
    const banksAfter = (await L.idbAll(page, 'banks')).length;
    const sjAfter = await L.idbCount(page, 'progress', 'bankId', 'builtin-shenjing');
    R.info(`重开后: 累计已答=${totalAfter} banks=${banksAfter} 神经病学 progress=${sjAfter}`);
    R.ok(
      'M 关闭并重开浏览器后首页「累计已答」保持（> 0 且数值一致）',
      totalAfter === totalBefore && totalAfter > 0,
      `${totalBefore} → ${totalAfter}`,
    );
    R.ok('M 关闭并重开浏览器后题库数量保持', banksAfter === banksBefore, `${banksBefore} → ${banksAfter}`);
    R.ok(
      'M 关闭并重开浏览器后单库进度保持（神经病学 progress 一致）',
      sjAfter === sjBefore,
      `${sjBefore} → ${sjAfter}`,
    );
    await L.go(page, '/bank/builtin-shenjing', 900);
    await L.waitText(page, /已做/, 15000);
    const sjDetail = await mainText(page);
    R.ok('M 重开后神经病学详情仍显示已做 > 0', /已做\s*[1-9]/.test(sjDetail), sjDetail.slice(0, 220));
    await L.shot(page, 'm06-after-restart-home');
  } catch (e) {
    R.info('脚本异常: ' + (e && e.stack ? e.stack : e));
    R.ok('M/N 脚本完整执行（无异常中断）', false, e && e.message ? e.message : String(e));
  } finally {
    const merged = {
      console: [...(logsFirst.console || []), ...(logs && logs.console ? logs.console : [])],
      pageerror: [...(logsFirst.pageerror || []), ...(logs && logs.pageerror ? logs.pageerror : [])],
      http: [...(logsFirst.http || []), ...(logs && logs.http ? logs.http : [])],
    };
    R.summary(merged);
    await ctx.close().catch(() => {});
  }
})();

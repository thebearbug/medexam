/**
 * QA-07 / H 统计
 * - /stats 指标与本地库中真实数据一致（累计已答/正确率/已做/连续天数/错题数/收藏数）
 * - 每日答题图 / 正确率图渲染；选定题库后出现章节正确率 Top10 与题型正确率
 */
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


function num(s) {
  const m = /-?\d+(\.\d+)?/.exec(String(s || ''));
  return m ? Number(m[0]) : NaN;
}

/** 直接从 IndexedDB 读 progress / daily，作为「真实数据」基准 */
async function idbOverview(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('medexam');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['progress', 'daily', 'attempts'], 'readonly');
          const out = { all: null, neike: null, daily: null, attemptsCount: 0 };
          const pReq = tx.objectStore('progress').getAll();
          pReq.onsuccess = () => {
            const rows = pReq.result || [];
            const agg = (list) => {
              let attempts = 0;
              let correct = 0;
              let done = 0;
              let wrong = 0;
              let fav = 0;
              for (const p of list) {
                attempts += p.attempts || 0;
                correct += p.correctCount || 0;
                if ((p.attempts || 0) > 0) done++;
                if (p.inWrong && !p.mastered) wrong++;
                if (p.favorite) fav++;
              }
              return { attempts, correct, done, wrong, fav };
            };
            out.all = agg(rows);
            out.neike = agg(rows.filter((r) => r.bankId === 'builtin-neike'));
          };
          const dReq = tx.objectStore('daily').getAll();
          dReq.onsuccess = () => {
            const rows = dReq.result || [];
            let attempts = 0;
            let correct = 0;
            let durationMs = 0;
            for (const r of rows) {
              attempts += r.attempts || 0;
              correct += r.correct || 0;
              durationMs += r.durationMs || 0;
            }
            out.daily = { attempts, correct, durationMs, days: rows.length };
          };
          const aReq = tx.objectStore('attempts').count();
          aReq.onsuccess = () => {
            out.attemptsCount = aReq.result;
          };
          tx.oncomplete = () => {
            db.close();
            resolve(out);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
}

function parseCards(text) {
  const t = String(text || '').replace(/\n/g, ' ');
  const pick = (re) => {
    const m = re.exec(t);
    return m ? m[1] : '';
  };
  return {
    totalAttempts: num(pick(/累计已答\s*(\d+)/)),
    totalAccuracy: pick(/累计正确率\s*([\d.]+%|—)/),
    doneCount: num(pick(/已做题目\s*(\d+)/)),
    streak: num(pick(/连续学习\s*(\d+)/)),
    wrongCount: num(pick(/错题数\s*(\d+)/)),
    favCount: num(pick(/收藏数\s*(\d+)/)),
    raw: t.slice(0, 700),
  };
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_07_stats');

  try {
    const idb = await (async () => {
      await L.go(page, '/');
      return idbOverview(page);
    })();
    R.info('IDB 基准: ' + JSON.stringify(idb));
    R.info(`（参考）attempts 表行数=${idb.attemptsCount}，与 progress 累计可能因测试脚本删除 progress 而不同`);

    // ---------- 全部题库 ----------
    await L.go(page, '/stats', 1200);
    let tp = await L.waitText(page, /学习统计/, 20000);
    await L.sleep(600);
    let main = await page.locator('main').innerText();
    const cards = parseCards(main);
    R.info('统计页（全部题库）: ' + JSON.stringify({ ...cards, raw: undefined }));
    R.eq('H 累计已答 = progress 累计作答数', cards.totalAttempts, idb.all.attempts);
    const expAcc = idb.all.attempts > 0 ? Math.round((idb.all.correct / idb.all.attempts) * 1000) / 10 : 0;
    R.ok('H 累计正确率 = 正确数/作答数', Math.abs(num(cards.totalAccuracy) - expAcc) < 0.15, `期望 ${expAcc}% 实际 ${cards.totalAccuracy}`);
    R.eq('H 已做题目数 = 有作答记录的题目数', cards.doneCount, idb.all.done);
    R.eq('H 错题数 = 未掌握错题数', cards.wrongCount, idb.all.wrong);
    R.eq('H 收藏数 = 收藏题目数', cards.favCount, idb.all.fav);
    R.ok('H 连续学习天数 >= 1', cards.streak >= 1, String(cards.streak));
    await L.shot(page, 'h01-stats-all');

    // 趋势图
    const trendText = (await page.locator('section').filter({ hasText: '学习趋势' }).first().innerText()).replace(/\n/g, ' ');
    R.ok('H 学习趋势区显示「每日答题数」', /每日答题数/.test(trendText), trendText.slice(0, 200));
    R.ok('H 学习趋势区显示「每日正确率」', /每日正确率/.test(trendText), trendText.slice(0, 200));
    const mSum = /合计\s*(\d+)\s*题/.exec(trendText);
    R.eq('H 近 7 天答题合计 = daily 累计', mSum && mSum[1], idb.daily.attempts);
    const svgCount = await page.locator('main svg').count();
    R.ok('H 趋势图（SVG）已渲染', svgCount >= 2, `svg=${svgCount}`);
    await L.shot(page, 'h02-stats-trend');

    // 近 30 天切换
    await page.getByRole('tab', { name: '近 30 天' }).click();
    await L.sleep(800);
    const mSum30 = /合计\s*(\d+)\s*题/.exec((await page.locator('section').filter({ hasText: '学习趋势' }).first().innerText()).replace(/\n/g, ' '));
    R.eq('H 切换到近 30 天后合计不变', mSum30 && mSum30[1], idb.daily.attempts);

    // ---------- 选定题库（内科学）----------
    await page.locator('main button').filter({ hasText: /^内科学$/ }).first().click();
    await L.sleep(1500);
    main = await page.locator('main').innerText();
    const cards2 = parseCards(main);
    R.info('统计页（内科学）: ' + JSON.stringify({ ...cards2, raw: undefined }));
    R.eq('H 内科学累计已答 = 该库 progress 累计', cards2.totalAttempts, idb.neike.attempts);
    R.eq('H 内科学错题数 = 该库未掌握错题数', cards2.wrongCount, idb.neike.wrong);
    R.eq('H 内科学收藏数 = 该库收藏数', cards2.favCount, idb.neike.fav);
    R.ok('H 选定题库后出现「章节正确率（薄弱优先 Top 10）」', /章节正确率（薄弱优先 Top 10）/.test(main), main.slice(0, 300).replace(/\n/g, ' | '));
    R.ok('H 选定题库后出现「题型正确率」', /题型正确率/.test(main), main.slice(0, 300).replace(/\n/g, ' | '));
    const weakRows = await page.locator('main button').filter({ hasText: /已做 \d+\/\d+ ·/ }).count();
    R.ok('H 章节正确率条目数量 1..10（Top10）', weakRows >= 1 && weakRows <= 10, `rows=${weakRows}`);
    const weakTxt = (await page.locator('main button').filter({ hasText: /已做 \d+\/\d+ ·/ }).first().innerText()).replace(/\n/g, ' ');
    R.info('薄弱章节首条: ' + weakTxt);
    R.ok('H 章节条目含章节名与已做/正确率', /已做 \d+\/\d+ · [\d.]+%/.test(weakTxt), weakTxt);
    await L.shot(page, 'h03-stats-neike');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await L.sleep(600);
    await L.shot(page, 'h04-stats-neike-bottom');
    const typeSection = (await page.locator('section').filter({ hasText: '题型正确率' }).first().innerText()).replace(/\n/g, ' ');
    R.ok('H 题型正确率区列出题型与正确率', /A1型题/.test(typeSection), typeSection.slice(0, 300));

    // 与题库详情页口径一致
    await L.go(page, '/bank/builtin-neike', 1200);
    const bankText = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    const mDone = /已做\s*(\d+)/.exec(bankText);
    R.eq('H 题库详情页「已做」与统计页「已做题目」一致', mDone && mDone[1], cards2.doneCount);
  } catch (e) {
    R.ok('脚本未抛异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    const s = R.summary(logs);
    await ctx.close();
    process.exitCode = s.fail > 0 ? 1 : 0;
  }
})();

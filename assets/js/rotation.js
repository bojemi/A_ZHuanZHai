import { isHardExcluded } from './scoring.js';

export function computeV3Rebalance({
  holdings = [],
  allBonds = [],
  scoredResult,
  minPrice = 100,
  maxPrice = 150,
  targetCount = 10,
  scoreBuffer = 5
}) {
  const bondMap = new Map();
  allBonds.forEach(b => {
    bondMap.set(b.code, b);
    if (b.bondName) bondMap.set(b.bondName.trim(), b);
  });

  const rankedList = scoredResult.rankedTableList || [];
  const buyableRanked = scoredResult.buyableRanked || [];

  // Map each ranked bond to its rank in rankedList (1-based)
  const rankMap = new Map();
  rankedList.forEach((b, idx) => {
    rankMap.set(b.code, idx + 1);
  });

  const mandatorySells = []; // { bond, reason }
  const tentativeHold = []; // { bond, holdInputName }

  // 1. Resolve holdings & check mandatory sells
  holdings.forEach(item => {
    const rawNameOrCode = typeof item === 'string' ? item.trim() : (item.code || item.name || '');
    if (!rawNameOrCode) return;

    let matched = bondMap.get(rawNameOrCode);
    if (!matched) {
      // Try searching by partial code or name
      matched = allBonds.find(b => b.code === rawNameOrCode || b.bondName?.includes(rawNameOrCode));
    }

    if (!matched) {
      mandatorySells.push({
        bond: { code: rawNameOrCode, bondName: rawNameOrCode, price: 0, computedScore: 0 },
        reason: '未在当前行情池中'
      });
      return;
    }

    // Check hard exclusions
    const exclusion = isHardExcluded(matched);
    if (exclusion.excluded) {
      mandatorySells.push({ bond: matched, reason: '触发强赎/ST/剩余期限不足1年' });
      return;
    }

    // Check price bounds
    const price = Number(matched.price);
    if (price < minPrice || (maxPrice !== null && price >= maxPrice)) {
      const pReason = maxPrice !== null ? `价格跌破${minPrice}元或达到${maxPrice}元` : `价格跌破${minPrice}元`;
      mandatorySells.push({ bond: matched, reason: pReason });
      return;
    }

    // Check intraday surge >= 5%
    const changePct = Number(matched.changePct ?? 0);
    if (changePct >= 5) {
      mandatorySells.push({ bond: matched, reason: '当日涨幅达到5%' });
      return;
    }

    // Passed mandatory checks
    tentativeHold.push({ bond: matched, rawInput: rawNameOrCode });
  });

  // 2. Build buyCandidates from buyableRanked
  // Filter out: already in tentativeHold, price >= maxPrice - 1, changePct >= 5
  const heldCodes = new Set(tentativeHold.map(h => h.bond.code));
  
  const buyCandidates = buyableRanked.filter(b => {
    if (heldCodes.has(b.code)) return false;
    const price = Number(b.price);
    if (maxPrice !== null && price >= maxPrice - 1) return false; // skip >= 149
    const changePct = Number(b.changePct ?? 0);
    if (changePct >= 5) return false; // skip intraday >= 5%
    return true;
  });

  // 3. Evaluate tentativeHold against Top-10
  const holdList = [];
  const outOfTop10 = [];

  tentativeHold.forEach(item => {
    const bond = item.bond;
    const rank = rankMap.get(bond.code) || 999;
    if (rank <= targetCount) {
      holdList.push(bond);
    } else {
      outOfTop10.push({ bond, rank });
    }
  });

  // 4. Fill empty slots and evaluate out-of-top-10 with scoreBuffer
  const buyList = [];
  const regularSells = []; // { bond, reason }

  // Sort outOfTop10 ascending by computedScore (weakest first)
  outOfTop10.sort((a, b) => (a.bond.computedScore ?? 0) - (b.bond.computedScore ?? 0));

  // Total currently kept tentative holdings = holdList.length + outOfTop10.length.
  // First fill strictly empty slots (targetCount - tentativeHold.length) from buyCandidates.
  let emptySlots = Math.max(0, targetCount - tentativeHold.length);
  while (emptySlots > 0 && buyCandidates.length > 0) {
    const candidate = buyCandidates.shift();
    buyList.push(candidate);
    emptySlots--;
  }

  // Then for each out-of-top-10 held bond, compare against the next highest-scoring available buyCandidate
  outOfTop10.forEach(item => {
    const heldBond = item.bond;
    if (buyCandidates.length > 0) {
      const candidate = buyCandidates[0];
      const diff = (candidate.computedScore ?? 0) - (heldBond.computedScore ?? 0);
      if (diff > scoreBuffer) {
        buyCandidates.shift();
        buyList.push(candidate);
        regularSells.push({
          bond: heldBond,
          reason: `退出前10且评分差距超过${scoreBuffer}分`
        });
      } else {
        holdList.push(heldBond);
      }
    } else {
      holdList.push(heldBond);
    }
  });

  // Combine mandatory sells and regular sells into sellGroups
  const allSellsMap = new Map(); // reason -> Array<bond>
  
  mandatorySells.forEach(s => {
    if (!allSellsMap.has(s.reason)) allSellsMap.set(s.reason, []);
    allSellsMap.get(s.reason).push(s.bond);
  });

  regularSells.forEach(s => {
    if (!allSellsMap.has(s.reason)) allSellsMap.set(s.reason, []);
    allSellsMap.get(s.reason).push(s.bond);
  });

  const sellGroups = [];
  allSellsMap.forEach((bonds, reason) => {
    sellGroups.push({ reason, bonds });
  });

  // Calculate next holdings list (holdList + buyList)
  const nextHoldings = [...holdList, ...buyList].map(b => `${b.code} ${b.bondName}`);

  // Format clean copyable summary text
  let summaryText = `【A转债V3策略调仓结果】\n`;
  summaryText += `📅 调仓时间: ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()}\n\n`;
  
  summaryText += `🟢 买入名单 (${buyList.length}只):\n`;
  if (buyList.length === 0) {
    summaryText += `(无)\n`;
  } else {
    buyList.forEach((b, i) => {
      summaryText += `${i + 1}. ${b.code} ${b.bondName} (现价: ${b.price}, 评分: ${b.computedScore ?? '-'})\n`;
    });
  }

  summaryText += `\n🔴 卖出名单 (${sellGroups.reduce((acc, g) => acc + g.bonds.length, 0)}只):\n`;
  if (sellGroups.length === 0) {
    summaryText += `(无)\n`;
  } else {
    sellGroups.forEach(g => {
      summaryText += `• 原因: ${g.reason}\n`;
      g.bonds.forEach(b => {
        summaryText += `  - ${b.code} ${b.bondName} (现价: ${b.price}, 评分: ${b.computedScore ?? '-'})\n`;
      });
    });
  }

  summaryText += `\n🟡 继续持有 (${holdList.length}只):\n`;
  if (holdList.length === 0) {
    summaryText += `(无)\n`;
  } else {
    holdList.forEach((b, i) => {
      summaryText += `${i + 1}. ${b.code} ${b.bondName} (现价: ${b.price}, 评分: ${b.computedScore ?? '-'}, 排名: ${rankMap.get(b.code) || '未入榜'})\n`;
    });
  }

  return {
    buyList,
    sellGroups,
    holdList,
    nextHoldings,
    summaryText
  };
}

export const DEFAULT_WEIGHTS = {
  lowPrice: 25,
  lowPremium: 20,
  smallSize: 25,
  highVolatility: 15,
  smallStockCap: 10,
  lowPurePremium: 5
};

export function isHardExcluded(bond) {
  if (bond.isST || bond.stockName?.includes('ST') || bond.bondName?.includes('ST')) {
    return { excluded: true, reason: '正股ST' };
  }
  if (bond.listedDays !== null && bond.listedDays !== undefined && bond.listedDays <= 3) {
    return { excluded: true, reason: '上市未超3个交易日' };
  }
  if (bond.remainYears !== null && bond.remainYears !== undefined && bond.remainYears < 1) {
    return { excluded: true, reason: '原合同剩余期限不足1年' };
  }
  if (bond.isRedeemed || (bond.redeemRemainDays !== null && bond.redeemRemainDays !== undefined && bond.redeemRemainDays <= 3)) {
    return { excluded: true, reason: '强赎触发剩余计数≤3或已公告强赎' };
  }
  return { excluded: false, reason: '' };
}

function computePercentiles(items, getValue, ascending = false) {
  const validItems = items.filter(item => {
    const val = getValue(item);
    return val !== null && val !== undefined && !isNaN(val);
  });
  
  if (validItems.length === 0) return new Map();

  validItems.sort((a, b) => {
    const va = getValue(a);
    const vb = getValue(b);
    return ascending ? va - vb : vb - va;
  });

  const rankMap = new Map();
  const n = validItems.length;
  if (n === 1) {
    rankMap.set(validItems[0], 1.0);
    return rankMap;
  }

  validItems.forEach((item, index) => {
    const score = 1.0 - (index / (n - 1));
    rankMap.set(item, score);
  });

  return rankMap;
}

export function filterAndScorePool(allBonds, { minPrice, maxPrice, scoreMode, weights }) {
  const activeWeights = weights || DEFAULT_WEIGHTS;
  
  const filtered = [];
  const allScoredMap = new Map();

  allBonds.forEach(bond => {
    const exclusion = isHardExcluded(bond);
    const price = Number(bond.price);
    const satisfiesPrice = price >= minPrice && (maxPrice === null || price < maxPrice);
    
    if (!exclusion.excluded && satisfiesPrice) {
      filtered.push(bond);
    }
  });

  const useImported = scoreMode === 'imported' && minPrice === 100 && maxPrice === 150;
  let computedScoresMap = new Map();

  if (useImported && filtered.some(b => b.score !== null && b.score !== undefined && !isNaN(b.score))) {
    filtered.forEach(bond => {
      const s = Number(bond.score);
      computedScoresMap.set(bond, isNaN(s) ? 200 : s);
    });
  } else {
    const pPrice = computePercentiles(filtered, b => Number(b.price), true);
    const pPremium = computePercentiles(filtered, b => Number(b.premiumRt ?? b.convertPremiumRate), true);
    const pSize = computePercentiles(filtered, b => Number(b.currIssAmt ?? b.bondSize), true);
    const pVol = computePercentiles(filtered, b => Number(b.stockVolatility ?? b.volatility), false);
    const pCap = computePercentiles(filtered, b => Number(b.stockMarketCap ?? b.marketCap), true);
    const pPure = computePercentiles(filtered, b => Number(b.purePremium ?? b.cbPurePremiumRatio), true);

    const totalWeight = Object.values(activeWeights).reduce((a, b) => a + b, 0) || 100;

    filtered.forEach(bond => {
      const sPrice = pPrice.get(bond) ?? 0.5;
      const sPrem = pPremium.get(bond) ?? 0.5;
      const sSize = pSize.get(bond) ?? 0.5;
      const sVol = pVol.get(bond) ?? 0.5;
      const sCap = pCap.get(bond) ?? 0.5;
      const sPure = pPure.get(bond) ?? 0.5;

      const weightedSum = 
        sPrice * (activeWeights.lowPrice ?? 25) +
        sPrem * (activeWeights.lowPremium ?? 20) +
        sSize * (activeWeights.smallSize ?? 25) +
        sVol * (activeWeights.highVolatility ?? 15) +
        sCap * (activeWeights.smallStockCap ?? 10) +
        sPure * (activeWeights.lowPurePremium ?? 5);

      const normalized = weightedSum / totalWeight;
      const scaled = 160 + normalized * 115;
      computedScoresMap.set(bond, Number(scaled.toFixed(1)));
    });
  }

  filtered.forEach(bond => {
    bond.computedScore = computedScoresMap.get(bond) ?? 200;
    allScoredMap.set(bond.code, bond.computedScore);
  });

  filtered.sort((a, b) => b.computedScore - a.computedScore);

  const rankedTableList = [...filtered];
  const liquidityExcluded = [];
  const buyableRanked = [];

  filtered.forEach((bond, index) => {
    const rank = index + 1;
    const turnover = bond.prevTurnoverWan !== null && bond.prevTurnoverWan !== undefined && bond.prevTurnoverWan !== ''
      ? Number(bond.prevTurnoverWan)
      : null;
    const lacksLiquidity = turnover === null || Number.isNaN(turnover) || turnover < 1000;

    if (lacksLiquidity) {
      if (rank <= 10) {
        liquidityExcluded.push({
          ...bond,
          candidateRank: rank,
          liquidityReason: turnover === null || Number.isNaN(turnover)
            ? '前日成交额缺失'
            : `前日成交额 ${turnover.toFixed(2)}万 < 1000万`
        });
      }
    } else {
      buyableRanked.push(bond);
    }
  });

  return {
    rankedTableList,
    buyableRanked,
    liquidityExcluded,
    allScoredMap
  };
}

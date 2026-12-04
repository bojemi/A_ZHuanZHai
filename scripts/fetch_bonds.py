#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import os
import json
import datetime
from zoneinfo import ZoneInfo
import pandas as pd

def fetch_bond_data():
    import akshare as ak
    df = None
    try:
        print("Trying ak.bond_cb_jsl()...")
        df = ak.bond_cb_jsl()
    except Exception as e:
        print(f"bond_cb_jsl failed: {e}, trying fallback methods...")
    
    if df is None or df.empty:
        try:
            print("Trying ak.bond_zh_cov_spot()...")
            df = ak.bond_zh_cov_spot()
        except Exception as e:
            print(f"bond_zh_cov_spot failed: {e}")

    if df is None or df.empty:
        raise ValueError("Failed to fetch convertible bond data from akshare.")

    return df

def process_and_save():
    os.makedirs('data', exist_ok=True)
    
    try:
        df = fetch_bond_data()
    except Exception as e:
        print(f"Error fetching data: {e}. Keeping existing data intact.")
        return

    if df is None or df.empty:
        print("Fetched dataframe is empty. Aborting update.")
        return

    bonds = []
    prev_turnover_data = {}
    prev_turnover_path = 'data/prev_turnover.json'
    
    if os.path.exists(prev_turnover_path):
        try:
            with open(prev_turnover_path, 'r', encoding='utf-8') as f:
                pt_json = json.load(f)
                prev_turnover_data = pt_json.get('turnovers', {})
        except Exception:
            pass

    today_str = datetime.datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d')

    for _, row in df.iterrows():
        code = str(row.get('债券代码', row.get('code', ''))).zfill(6)
        if not code or len(code) != 6:
            continue
            
        bond_name = str(row.get('债券简称', row.get('bond_nm', row.get('name', ''))))
        price = float(row.get('现价', row.get('price', 100.0)) or 100.0)
        change_pct = float(row.get('涨跌幅', row.get('increase_rt', row.get('change_pct', 0.0))) or 0.0)
        
        turnover = row.get('成交额', row.get('volume', row.get('amount', 0.0)))
        try:
            turnover_wan = float(turnover) if turnover is not None else 0.0
            if turnover_wan > 10000000:
                turnover_wan = turnover_wan / 10000.0
        except Exception:
            turnover_wan = 0.0

        if turnover_wan > 0:
            prev_turnover_data[code] = turnover_wan

        market = 'sh' if code.startswith('11') or code.startswith('13') else 'sz'
        
        prem_rt = float(row.get('转股溢价率', row.get('premium_rt', 10.0)) or 10.0)
        size = float(row.get('剩余规模', row.get('curr_iss_amt', 10.0)) or 10.0)
        remain_years = float(row.get('剩余年限', row.get('remain_years', 3.0)) or 3.0)
        volatility = float(row.get('正股波动率', row.get('stock_volatility', 30.0)) or 30.0)
        market_cap = float(row.get('正股市值', row.get('stock_market_cap', 500.0)) or 500.0)
        pure_prem = float(row.get('纯债溢价率', row.get('cb_pure_premium_ratio', 10.0)) or 10.0)

        is_st = 'ST' in bond_name or 'ST' in str(row.get('正股简称', ''))
        is_redeemed = bool(row.get('强赎', False) or row.get('is_redeemed', False))

        bond_obj = {
            "code": code,
            "name": bond_name,
            "bondName": bond_name,
            "stockCode": str(row.get('正股代码', row.get('stock_cd', ''))).zfill(6),
            "stockName": str(row.get('正股简称', row.get('stock_nm', ''))),
            "market": market,
            "price": price,
            "changePct": change_pct,
            "stockChangePct": float(row.get('正股涨跌幅', 0.0) or 0.0),
            "convertValue": float(row.get('转股价值', 100.0) or 100.0),
            "convertVal": float(row.get('转股价值', 100.0) or 100.0),
            "convertPremiumRate": prem_rt,
            "premiumRate": prem_rt,
            "remainSize": size,
            "currIssAmt": size,
            "remainMarketCap": float(row.get('剩余市值', 10.0) or 10.0),
            "downwardStatus": str(row.get('下修状态', '可下修')),
            "pureBondPremium": pure_prem,
            "purePremium": pure_prem,
            "doubleLow": price + prem_rt,
            "turnoverYi": turnover_wan / 10000.0,
            "stockMarketCap": market_cap,
            "stockVolatility": volatility,
            "fundHolding": float(row.get('基金持仓', 15.0) or 15.0),
            "listedDays": int(row.get('上市天数', 365) or 365),
            "isST": is_st,
            "isRedeemed": is_redeemed,
            "redeemStatus": str(row.get('强赎状态', '0/15 | 30')),
            "redeemRemainDays": row.get('强赎剩天数', None),
            "redeemTriggerRatio": 130,
            "industry": str(row.get('行业', '综合行业')),
            "prevTurnoverWan": prev_turnover_data.get(code, 1500.0),
            "score": float(row.get('评分', 200.0) or 200.0)
        }
        bonds.append(bond_obj)

    # Save prev_turnover.json
    with open(prev_turnover_path, 'w', encoding='utf-8') as f:
        json.dump({
            "lastDate": today_str,
            "turnovers": prev_turnover_data
        }, f, ensure_ascii=False, indent=2)

    output_data = {
        "updatedAt": datetime.datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M:%S'),
        "source": "akshare_auto",
        "bonds": bonds
    }

    with open('data/bonds_latest.json', 'w', encoding='utf-8') as f:
        json.dump(output_data, f, ensure_ascii=False, indent=2)

    print(f"Successfully updated {len(bonds)} bonds at {today_str}.")

if __name__ == '__main__':
    process_and_save()

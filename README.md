# A转债量化选债与V3网格轮动系统 (A_ZHuanZHai)

🌐 **在线预览地址**: [https://bojemi.github.io/A_ZHuanZHai/](https://bojemi.github.io/A_ZHuanZHai/)

## 📖 项目简介
本项目是一个专注于 A 股可转债量化选债、多因子评分、流动性监控及 **V3 策略轮动调仓** 的现代化 Web 应用。采用纯前端 ES 模块架构搭配 GitHub Actions 自动化行情抓取，为投资者提供高效、透明、开箱即用的转债投资决策工具。

---

## ⚙️ V3 核心策略与轮动规则

1. **强硬排除规则 (Hard Exclusion)**：
   - 正股为 ST 或近期存在 ST 风险。
   - 上市未满 3 个交易日的次新债。
   - 原合同剩余期限不足 1 年（`< 1.0`年）。
   - 已公告强赎或强赎触发剩余计数 `<= 3` 天。

2. **价格区间过滤**：
   - 默认价格区间 `100 ~ 150` 元（支持一键切换最大/最小价格档位）。

3. **多因子评分模型 (Multi-Factor Scoring)**：
   - 默认权重配置：
     - **低价格** (`lowPrice`: 25%)
     - **低溢价率** (`lowPremium`: 20%)
     - **小规模** (`smallSize`: 25%)
     - **高波动** (`highVolatility`: 15%)
     - **小市值** (`smallStockCap`: 10%)
     - **低纯债溢价** (`lowPurePremium`: 5%)
   - 动态百分位排序计算，综合评分映射至 `160 ~ 275` 区间。支持导入外部自定义评分或自定义因子权重。

4. **流动性监控与过滤 (Liquidity Watch)**：
   - 对评分排名前 10 的候选转债进行前日成交额 (`prevTurnoverWan`) 校验：成交额低于 `1000万元` 的标的将被移出买入候选池并进入流动性观察哨。

5. **V3 轮动调仓逻辑**：
   - **强制卖出条件**（越过 5 分缓冲）：未在行情池中、触发强赎/ST/到期、价格跌破下限或触及上限、当日涨幅 `>= 5%`。
   - **排名前 10 留存**：持仓标的若在当前排行榜前 10 以内，稳稳留存。
   - **5 分缓冲区间**：排名跌出前 10 的持仓标的，只有当候选替代标的评分超越其 `5分以上` 时才进行置换（防止频繁摩擦交易）。

---

## 🤖 自动化与 GitHub Actions
- **自动更新时间表**：
  - 每个交易日北京时间 **14:22**（盘中临近尾盘）与 **15:30**（收盘后清算）。
  - 支持 `workflow_dispatch` 手动一键触发更新。
- **数据流**：Python 脚本通过 `akshare` 抓取最新行情，并维护历史成交额记录（`data/prev_turnover.json`），自动生成包含 25 个核心字段的 `data/bonds_latest.json`。

---

## 💻 本地开发与使用
1. 克隆仓库：
   ```bash
   git clone https://github.com/bojemi/A_ZHuanZHai.git
   cd A_ZHuanZHai
   ```
2. 安装 Python 依赖（用于本地行情抓取）：
   ```bash
   pip install -r requirements.txt
   python scripts/fetch_bonds.py
   ```
3. 启动本地静态服务器预览：
   ```bash
   python3 -m http.server 8080
   ```
   并在浏览器打开 `http://localhost:8080`。

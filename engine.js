
/** 원리금균등 월 납입액(원 단위 반올림). 금리 0%면 원금 균등 분할. */
export function monthlyPayment(balance, annualRatePct, months) {
  if (balance <= 0 || months <= 0) return 0;
  const r = annualRatePct / 1200;
  if (r === 0) return Math.round(balance / months);
  return Math.round((balance * r) / (-Math.expm1(-months * Math.log1p(r))));
}









function toPhase(row, month = row?.month) {
  if (month === undefined) return null;
  return {
    month,
    regular: row?.regular ?? 0,
    bank: row?.bankPayment ?? 0,
    company: row?.companyPayment ?? 0,
    car: row?.carPayment ?? 0,
    lump: row?.companyLump ?? 0,
  };
}

/** 월 단위 시뮬레이션. validateScenario를 통과한 입력을 전제로 한다. */
export function simulate(s) {
  const warnings = [];

  const bankN = s.bank.amount > 0 ? s.bank.termYears * 12 : 0;
  const fixedN = Math.min(s.bank.fixedYears * 12, bankN);

  const C = s.company.amount;
  const G = s.company.graceMonths;
  const N = s.company.installmentMonths;
  const M = s.company.lumpMonth;
  const exclude = s.company.lumpMode === "exclude";
  const lumpPlanned = C > 0 && M >= 1 ? Math.min(s.company.lumpAmount, C) : 0;
  // 분할상환 대상 원금과, 목돈으로 따로 갚을 원금을 분리해 잔액 초과 상환을 막는다.
  let scheduled = exclude ? C - lumpPlanned : C;
  let lumpBucket = exclude ? lumpPlanned : 0;
  const companyInstallment = scheduled > 0 && N > 0 ? Math.round(scheduled / N) : 0;
  const companyEnd =
    C > 0 ? Math.max(scheduled > 0 ? G + N : 0, exclude && lumpPlanned > 0 ? M : 0) : 0;

  const carN = s.car.enabled && s.car.balance > 0 ? s.car.months : 0;
  const maxMonths = Math.max(bankN, companyEnd, carN);

  let bankBal = bankN > 0 ? s.bank.amount : 0;
  let bankRate = s.bank.rate;
  let bankPay = monthlyPayment(bankBal, bankRate, bankN);
  let carBal = carN > 0 ? s.car.balance : 0;
  const carPay = monthlyPayment(carBal, s.car.rate, carN);

  const rows = [];
  let cumInterest = 0;
  let lumpPaid = 0;

  for (let m = 1; m <= maxMonths; m++) {
    // 은행: 고정기간 종료 다음 달, 잔액과 잔여기간으로 월 납입 재계산
    let bankPayment = 0;
    let bankInterest = 0;
    if (bankBal > 0 && m <= bankN) {
      if (m === fixedN + 1 && fixedN < bankN) {
        bankRate = s.bank.postRate;
        bankPay = monthlyPayment(bankBal, bankRate, bankN - fixedN);
      }
      bankInterest = Math.round((bankBal * bankRate) / 1200);
      // 마지막 달은 남은 잔액을 전부 갚아 반올림 오차가 남지 않게 한다.
      const principal =
        m === bankN ? bankBal : Math.min(Math.max(bankPay - bankInterest, 0), bankBal);
      bankBal -= principal;
      bankPayment = principal + bankInterest;
    }

    // 회사 무이자
    let companyPayment = 0;
    let companyLump = 0;
    if (scheduled > 0 && m > G && m <= G + N) {
      companyPayment = m === G + N ? scheduled : Math.min(companyInstallment, scheduled);
      scheduled -= companyPayment;
    }
    if (lumpPlanned > 0 && m === M) {
      if (exclude) {
        companyLump = lumpBucket;
        lumpBucket = 0;
      } else {
        companyLump = Math.min(lumpPlanned, scheduled);
        scheduled -= companyLump;
        if (companyLump < lumpPlanned)
          warnings.push(
            `목돈 상환 시점의 회사 대출 잔액이 부족해 ${companyLump.toLocaleString("ko-KR")}원만 상환됩니다.`,
          );
      }
      lumpPaid = companyLump;
    }

    // 자동차
    let carPayment = 0;
    let carInterest = 0;
    if (carBal > 0 && m <= carN) {
      carInterest = Math.round((carBal * s.car.rate) / 1200);
      const principal = m === carN ? carBal : Math.min(Math.max(carPay - carInterest, 0), carBal);
      carBal -= principal;
      carPayment = principal + carInterest;
    }

    cumInterest += bankInterest + carInterest;
    const companyBalance = scheduled + lumpBucket;
    rows.push({
      month: m,
      bankPayment,
      bankInterest,
      bankBalance: bankBal,
      companyPayment,
      companyLump,
      companyBalance,
      carPayment,
      carInterest,
      carBalance: carBal,
      regular: bankPayment + companyPayment + carPayment,
      balance: bankBal + companyBalance + carBal,
      cumInterest,
    });
  }

  // 조기 종료로 생긴 빈 달 제거
  while (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last.regular === 0 && last.companyLump === 0) rows.pop();
    else break;
  }

  let maxRegular = { amount: 0, month: 0 };
  let totalPaid = 0;
  for (const r of rows) {
    if (r.regular > maxRegular.amount) maxRegular = { amount: r.regular, month: r.month };
    totalPaid += r.regular + r.companyLump;
  }

  const yearly = [];
  for (let y = 1; y <= Math.ceil(rows.length / 12); y++) {
    const slice = rows.slice((y - 1) * 12, y * 12);
    const last = slice[slice.length - 1];
    yearly.push({
      year: y,
      balance: last ? last.balance : 0,
      burden: slice.reduce((mx, r) => Math.max(mx, r.regular), 0),
      interest: slice.reduce((sum, r) => sum + r.bankInterest + r.carInterest, 0),
    });
  }

  return {
    rows,
    horizon: rows.length,
    totalInterest: cumInterest,
    totalPaid,
    maxRegular,
    companyInstallment,
    lumpPaid,
    phases: {
      initial: toPhase(rows[0], 1),
      afterGrace: C > 0 ? toPhase(rows[G], G + 1) : null,
      lump: lumpPaid > 0 ? toPhase(rows[M - 1]) : null,
      afterFixed: bankN > 0 && fixedN < bankN ? toPhase(rows[fixedN]) : null,
    },
    yearly,
    warnings,
  };
}

/** 실행 시점의 총 대출 잔액 */
export function initialBalance(s) {
  return (
    s.bank.amount + s.company.amount + (s.car.enabled && s.car.months > 0 ? s.car.balance : 0)
  );
}

/** n개월 납입 후 총 잔액 (완납 이후는 0) */
export function balanceAt(r, month) {
  if (month <= 0) return 0;
  return r.rows[month - 1]?.balance ?? 0;
}

/** n개월까지 낸 누적 이자 (완납 이후는 총이자) */
export function cumInterestAt(r, month) {
  if (month <= 0) return 0;
  return r.rows[month - 1]?.cumInterest ?? r.totalInterest;
}


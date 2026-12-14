import { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/database';
import { redisClient } from '../config/redis';
import { logger } from '../utils/logger';

const SUMMARY_TTL = 60; // seconds

const summaryKey = (from?: string, to?: string) =>
  `sales:summary:${from ?? 'all'}:${to ?? 'all'}`;

const dateWhere = (from?: string, to?: string) => {
  if (!from && !to) return {};
  const range: any = {};
  if (from) range.gte = new Date(from);
  if (to) range.lte = new Date(to);
  return { createdAt: range };
};

export async function listSales(req: Request, res: Response, next: NextFunction) {
  try {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const shopId = req.query.shopId as string | undefined;
    const from = req.query.from as string | undefined;
    const to = req.query.to as string | undefined;

    const where: any = { ...dateWhere(from, to) };
    if (shopId) where.shopId = shopId;

    const [total, items] = await Promise.all([
      prisma.salesRecord.count({ where }),
      prisma.salesRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { shop: true, product: true },
      }),
    ]);

    res.json({
      data: items,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    next(err);
  }
}

export async function createSale(req: Request, res: Response, next: NextFunction) {
  try {
    const { amount, quantity, shopId, productId, currency } = req.body;
    if (amount == null || shopId == null || productId == null) {
      return res.status(400).json({ error: 'amount, shopId, and productId are required' });
    }

    const sale = await prisma.salesRecord.create({
      data: {
        amount: Number(amount),
        quantity: quantity ? Number(quantity) : 1,
        shopId,
        productId,
        currency: currency || 'ETB',
      },
    });

    await redisClient.del(summaryKey());
    logger.info(`Sale created: ${sale.id} (amount=${sale.amount})`);
    res.status(201).json(sale);
  } catch (err) {
    next(err);
  }
}

export async function salesSummary(req: Request, res: Response, next: NextFunction) {
  try {
    const from = req.query.from as string | undefined;
    const to = req.query.to as string | undefined;
    const key = summaryKey(from, to);

    const cached = await redisClient.get(key);
    if (cached) {
      return res.json({ ...JSON.parse(cached), cached: true });
    }

    const agg = await prisma.salesRecord.aggregate({
      where: dateWhere(from, to),
      _sum: { amount: true },
      _avg: { amount: true },
      _count: { id: true },
    });

    const result = {
      totalRevenue: agg._sum.amount ?? 0,
      averageSale: agg._avg.amount ?? 0,
      count: agg._count.id,
      from: from ?? null,
      to: to ?? null,
    };

    await redisClient.set(key, JSON.stringify(result), { EX: SUMMARY_TTL });
    res.json({ ...result, cached: false });
  } catch (err) {
    next(err);
  }
}
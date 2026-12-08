import {
    Injectable,
    Logger,
    OnModuleInit,
    OnModuleDestroy,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

@Injectable()
export class PrismaService
    extends PrismaClient
    implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PrismaService.name);

    constructor(configService: ConfigService) {
        const adapter = new PrismaPg({
            connectionString:
                configService.getOrThrow<string>('DATABASE_URL'),

            max: 5,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 5000,
        });

        super({
            adapter,
            log: ['warn', 'error'],
        });
    }

    async onModuleInit(): Promise<void> {
        await this.$connect();

        await this.$queryRaw`SELECT 1`;

        this.logger.log('PostgreSQL connection established');
    }

    async onModuleDestroy(): Promise<void> {
        await this.$disconnect();

        this.logger.log('PostgreSQL connection closed');
    }
}
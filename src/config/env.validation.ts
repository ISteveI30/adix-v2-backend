import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),

  PORT: Joi.number().port().default(4000),

  DATABASE_URL: Joi.string().required(),

  FRONTEND_URL: Joi.string().uri().required(),

  CLERK_PUBLISHABLE_KEY: Joi.string().required(),

  CLERK_SECRET_KEY: Joi.string().required(),
});

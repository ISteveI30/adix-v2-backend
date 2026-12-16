import { PaginationDto } from '../dto/pagination.dto';
import { PaginatedResponse } from '../types/pagination.types';

export function getPagination(dto: PaginationDto) {
  const page = dto.page;
  const limit = dto.limit;

  return {
    page,
    limit,
    skip: (page - 1) * limit,
    take: limit,
  };
}

export function paginate<T>(
  data: T[],
  total: number,
  page: number,
  limit: number,
): PaginatedResponse<T> {
  const totalPages = Math.ceil(total / limit);

  return {
    data,
    meta: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },
  };
}

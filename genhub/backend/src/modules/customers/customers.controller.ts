import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
} from '@nestjs/common';
import { CustomersService } from './customers.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { CustomerQueryDto } from './dto/customer-query.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import {
  CurrentUser,
  JwtPayload,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@Controller('customers')
export class CustomersController {
  constructor(private service: CustomersService) {}

  @Get()
  @RequirePermissions('customers:view')
  findAll(@CurrentUser() user: JwtPayload, @Query() query: CustomerQueryDto) {
    return this.service.findAll(user.storeId, query);
  }

  @Get('search')
  @RequirePermissions('customers:view')
  search(@CurrentUser() user: JwtPayload, @Query('q') q: string) {
    return this.service.search(user.storeId, q ?? '');
  }

  @Post()
  @RequirePermissions('customers:create')
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateCustomerDto) {
    return this.service.create(user.storeId, dto);
  }

  @Get(':id')
  @RequirePermissions('customers:view')
  findOne(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.findOne(id, user.storeId);
  }

  @Get(':id/orders')
  @RequirePermissions('customers:view')
  getOrders(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.getOrders(id, user.storeId);
  }

  @Patch(':id')
  @RequirePermissions('customers:update')
  update(
    @Param('id') id: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.service.update(id, user.storeId, dto);
  }

  @Delete(':id')
  @RequirePermissions('customers:delete')
  remove(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.remove(id, user.storeId);
  }
}

# Two zones, three tiers: public (the NAT gateway), apps (the Lambdas, out through the NAT) and data (Aurora and its
# proxy, no way out). One NAT gateway keeps the bill down; a second zone's NAT is a later choice (aws/README.md).

data "aws_availability_zones" "zones" {
  state = "available"
}

locals {
  name  = "school-apps-${var.environment}"
  azs   = slice(data.aws_availability_zones.zones.names, 0, 2)
  cidr  = var.environment == "prod" ? "10.40.0.0/16" : "10.41.0.0/16"
  tiers = { public = 0, apps = 1, data = 2 }
}

resource "aws_vpc" "main" {
  cidr_block           = local.cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = local.name }
}

resource "aws_subnet" "tier" {
  for_each                = { for p in setproduct(keys(local.tiers), range(2)) : "${p[0]}-${p[1]}" => { tier = p[0], az = p[1] } }
  vpc_id                  = aws_vpc.main.id
  availability_zone       = local.azs[each.value.az]
  cidr_block              = cidrsubnet(local.cidr, 4, local.tiers[each.value.tier] * 2 + each.value.az)
  map_public_ip_on_launch = false
  tags                    = { Name = "${local.name}-${each.key}", tier = each.value.tier }
}

locals {
  public_subnets = [for k in ["public-0", "public-1"] : aws_subnet.tier[k].id]
  app_subnets    = [for k in ["apps-0", "apps-1"] : aws_subnet.tier[k].id]
  data_subnets   = [for k in ["data-0", "data-1"] : aws_subnet.tier[k].id]
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = local.name }
}

resource "aws_eip" "nat" {
  domain = "vpc"
  tags   = { Name = "${local.name}-nat" }
}

resource "aws_nat_gateway" "main" {
  allocation_id = aws_eip.nat.id
  subnet_id     = local.public_subnets[0]
  tags          = { Name = local.name }
  depends_on    = [aws_internet_gateway.main]
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
  tags = { Name = "${local.name}-public" }
}

resource "aws_route_table" "apps" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.main.id
  }
  tags = { Name = "${local.name}-apps" }
}

resource "aws_route_table" "data" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name}-data" }
}

resource "aws_route_table_association" "tier" {
  for_each       = aws_subnet.tier
  subnet_id      = each.value.id
  route_table_id = { public = aws_route_table.public.id, apps = aws_route_table.apps.id, data = aws_route_table.data.id }[each.value.tags.tier]
}

# S3 through a free gateway endpoint, so file traffic doesn't pay for the NAT.
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.apps.id]
}

resource "aws_security_group" "lambdas" {
  name        = "${local.name}-lambdas"
  description = "The platform's Lambdas: out to the proxy and AWS's APIs."
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_egress_rule" "lambdas_out" {
  security_group_id = aws_security_group.lambdas.id
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_security_group" "migrate" {
  name        = "${local.name}-migrate"
  description = "The migration Lambda: straight to the cluster's writer."
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_egress_rule" "migrate_out" {
  security_group_id = aws_security_group.migrate.id
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_security_group" "proxy" {
  name        = "${local.name}-proxy"
  description = "RDS Proxy: from the Lambdas, to the cluster."
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "proxy_from_lambdas" {
  security_group_id            = aws_security_group.proxy.id
  referenced_security_group_id = aws_security_group.lambdas.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_egress_rule" "proxy_to_db" {
  security_group_id            = aws_security_group.proxy.id
  referenced_security_group_id = aws_security_group.db.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_security_group" "db" {
  name        = "${local.name}-db"
  description = "Aurora: from the proxy and the migration Lambda only."
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "db_from_proxy" {
  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = aws_security_group.proxy.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_ingress_rule" "db_from_migrate" {
  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = aws_security_group.migrate.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

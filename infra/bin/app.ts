#!/usr/bin/env node
import "source-map-support/register";
import * as cdk from "aws-cdk-lib";
import { NetworkStack } from "../lib/network-stack";
import { KeycloakStack } from "../lib/keycloak-stack";
import { AppStack } from "../lib/app-stack";

const app = new cdk.App();

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? "us-east-1",
};

const domainName = (app.node.tryGetContext("domainName") as string) || undefined;
const hostedZoneId = (app.node.tryGetContext("hostedZoneId") as string) || undefined;
const hostedZoneName = (app.node.tryGetContext("hostedZoneName") as string) || undefined;

const dns =
  domainName && hostedZoneId && hostedZoneName
    ? { domainName, hostedZoneId, hostedZoneName }
    : undefined;

const network = new NetworkStack(app, "KcSpa-Network", { env });

const keycloak = new KeycloakStack(app, "KcSpa-Keycloak", {
  env,
  vpc: network.vpc,
  dns,
});

new AppStack(app, "KcSpa-App", {
  env,
  vpc: network.vpc,
  keycloakIssuer: keycloak.issuer,
  dns,
});

cdk.Tags.of(app).add("project", "keycloak-spa-poc");

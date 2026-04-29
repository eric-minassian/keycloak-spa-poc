import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as logs from "aws-cdk-lib/aws-logs";
import * as ecr_assets from "aws-cdk-lib/aws-ecr-assets";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import { Construct } from "constructs";
import type { DnsConfig } from "./dns";

type AppStackProps = cdk.StackProps & {
  vpc: ec2.Vpc;
  keycloakIssuer: string;
  dns?: DnsConfig;
};

const repoRoot = path.resolve(__dirname, "..", "..");

export class AppStack extends cdk.Stack {
  public readonly publicUrl: string;

  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);

    const { vpc, keycloakIssuer, dns } = props;

    const useHttps = dns !== undefined;
    const appHost = dns ? `app.${dns.domainName}` : undefined;
    const hostedZone = dns
      ? route53.HostedZone.fromHostedZoneAttributes(this, "Zone", {
          hostedZoneId: dns.hostedZoneId,
          zoneName: dns.hostedZoneName,
        })
      : undefined;
    const cert =
      hostedZone && appHost
        ? new acm.Certificate(this, "Cert", {
            domainName: appHost,
            validation: acm.CertificateValidation.fromDns(hostedZone),
          })
        : undefined;

    const albSg = new ec2.SecurityGroup(this, "AlbSg", { vpc, allowAllOutbound: true });
    albSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), "http");
    if (useHttps) albSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), "https");

    const alb = new elbv2.ApplicationLoadBalancer(this, "Alb", {
      vpc,
      internetFacing: true,
      securityGroup: albSg,
    });
    this.publicUrl = useHttps ? `https://${appHost}` : `http://${alb.loadBalancerDnsName}`;

    const cluster = new ecs.Cluster(this, "Cluster", {
      vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    // --- SPA (Nginx) service ---
    const webImage = new ecr_assets.DockerImageAsset(this, "WebImage", {
      directory: path.join(repoRoot, "apps", "web"),
      // Build the SPA bundle outside Docker (tsc + vite need workspace context).
      // The Dockerfile expects apps/web/dist/ to exist.
    });

    const webTask = new ecs.FargateTaskDefinition(this, "WebTask", { cpu: 256, memoryLimitMiB: 512 });
    webTask.addContainer("nginx", {
      image: ecs.ContainerImage.fromDockerImageAsset(webImage),
      portMappings: [{ containerPort: 8080 }],
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "web", logRetention: logs.RetentionDays.ONE_WEEK }),
    });

    const webSg = new ec2.SecurityGroup(this, "WebSg", { vpc, allowAllOutbound: true });
    webSg.addIngressRule(albSg, ec2.Port.tcp(8080), "alb -> nginx");

    const webService = new ecs.FargateService(this, "WebService", {
      cluster,
      taskDefinition: webTask,
      desiredCount: 1,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [webSg],
      assignPublicIp: false,
      circuitBreaker: { rollback: true },
      minHealthyPercent: 100,
    });

    // --- API service ---
    const apiImage = new ecr_assets.DockerImageAsset(this, "ApiImage", {
      directory: repoRoot,
      file: path.join("apps", "api", "Dockerfile"),
    });

    const apiTask = new ecs.FargateTaskDefinition(this, "ApiTask", { cpu: 256, memoryLimitMiB: 512 });
    apiTask.addContainer("api", {
      image: ecs.ContainerImage.fromDockerImageAsset(apiImage),
      portMappings: [{ containerPort: 3000 }],
      environment: {
        KEYCLOAK_ISSUER: keycloakIssuer,
        KEYCLOAK_AUDIENCE: "account",
        PORT: "3000",
      },
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "api", logRetention: logs.RetentionDays.ONE_WEEK }),
    });

    const apiSg = new ec2.SecurityGroup(this, "ApiSg", { vpc, allowAllOutbound: true });
    apiSg.addIngressRule(albSg, ec2.Port.tcp(3000), "alb -> api");

    const apiService = new ecs.FargateService(this, "ApiService", {
      cluster,
      taskDefinition: apiTask,
      desiredCount: 1,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [apiSg],
      assignPublicIp: false,
      circuitBreaker: { rollback: true },
      minHealthyPercent: 100,
    });

    // --- Listener + routing ---
    const webTg = new elbv2.ApplicationTargetGroup(this, "WebTg", {
      vpc,
      port: 8080,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      targets: [webService],
      healthCheck: { path: "/healthz", healthyHttpCodes: "200" },
      deregistrationDelay: cdk.Duration.seconds(30),
    });

    const apiTg = new elbv2.ApplicationTargetGroup(this, "ApiTg", {
      vpc,
      port: 3000,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      targets: [apiService],
      healthCheck: { path: "/healthz", healthyHttpCodes: "200" },
      deregistrationDelay: cdk.Duration.seconds(30),
    });

    const listener =
      useHttps && cert
        ? alb.addListener("Https", {
            port: 443,
            certificates: [cert],
            sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
            defaultAction: elbv2.ListenerAction.forward([webTg]),
          })
        : alb.addListener("Http", {
            port: 80,
            defaultAction: elbv2.ListenerAction.forward([webTg]),
          });

    if (useHttps) {
      alb.addListener("HttpRedirect", {
        port: 80,
        defaultAction: elbv2.ListenerAction.redirect({ protocol: "HTTPS", port: "443" }),
      });
    }

    listener.addAction("ApiRule", {
      priority: 10,
      conditions: [elbv2.ListenerCondition.pathPatterns(["/api/*"])],
      action: elbv2.ListenerAction.forward([apiTg]),
    });

    if (hostedZone && appHost) {
      new route53.ARecord(this, "AliasRecord", {
        zone: hostedZone,
        recordName: appHost,
        target: route53.RecordTarget.fromAlias(new targets.LoadBalancerTarget(alb)),
      });
    }

    new cdk.CfnOutput(this, "AlbDns", { value: alb.loadBalancerDnsName });
    new cdk.CfnOutput(this, "PublicUrl", { value: this.publicUrl });
  }
}

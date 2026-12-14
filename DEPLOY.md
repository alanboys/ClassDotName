# 班级名册账号版

新版使用 Node.js 22 或以上运行 `node server.cjs`。提供 HTTPS 的主机应把站点流量转发到该服务，服务端口取 `PORT`，绑定地址默认是 127.0.0.1。容器部署时可设置 `HOST=0.0.0.0`。

在主机的密钥或环境变量设置中填写：

- `GITHUB_DATA_TOKEN`：新建的 GitHub 精细权限令牌，仅授予 alanboys/dianming-data 的 Contents 读写。
- `CLASSBOOK_ADMIN_ACCOUNT`、`CLASSBOOK_ADMIN_PASSWORD`：首次运行时创建的系统管理员账号及密码。
- `CLASSBOOK_USERS_FILE`：持久化目录中的用户文件完整路径。默认 `private/users.json`。部署时使用持久卷并保留其访问权限，将它排除在公开仓库、静态资源和构建产物之外。

登录会话以 HttpOnly Cookie 标识，服务端闲置两小时失效。重启服务会结束现有会话。需要在本机通过 HTTP 测试时，可设置 `CLASSBOOK_LOCAL_HTTP=1`，实际部署使用 HTTPS。

系统管理员登录后进入「用户管理」，可添加、修改或停用账号，并给家长指定可查看的班级。班级和考勤继续使用私有仓库的原数据。

## 从 GitHub 迁到 Gitee

将 `GITEE_DATA_REPO` 设置为 `alan_qiankun/ClassDotName`，并在服务器配置 `GITEE_DATA_TOKEN`，账号版即使用 Gitee 数据仓库。未配置 Gitee 时继续使用 GitHub。

迁移工具默认把代码和数据迁到 `alan_qiankun/ClassDotName`。该仓库须设为私有，并初始化默认分支。在运行迁移工具的终端安全注入 `GITEE_OWNER`、`GITEE_DATA_TOKEN`、`GITHUB_DATA_TOKEN`。目标仓库名可用 `GITEE_CODE_REPO` 和 `GITEE_DATA_REPO_NAME` 修改。

先执行 `node migrate-gitee.cjs` 核对来源和目标，再执行 `node migrate-gitee.cjs --apply` 上传及回读校验。账号密码哈希及权限配置如果已经存在，应通过主机持久卷迁移 `CLASSBOOK_USERS_FILE`，不要提交到代码或名册仓库。切换前暂停旧站改动，确认新站读取 Gitee 最新数据后再恢复操作。


## 容器部署

在支持 Docker 的主机从私有代码仓库构建镜像：

```sh
docker build -t classdotname .
docker volume create classdotname-data
docker run -d --name classdotname --restart unless-stopped \
  --env-file /secure/classdotname.env \
  -p 127.0.0.1:8080:8080 -v classdotname-data:/data classdotname
```

通过 HTTPS 反向代理将站点域名转发到 127.0.0.1:8080。托管平台可改用自身的端口和 HTTPS 入口，并将持久卷挂载到 /data。首次启动时在主机的密钥配置中填写管理员账号和密码。使用 GitHub 线上名册时仅设置 GITHUB_DATA_TOKEN。已将最新名册迁到 Gitee 后，设置 GITEE_DATA_REPO 和 GITEE_DATA_TOKEN。令牌及密码保存在主机的密钥配置中。

# 部署生命周期与故障演练

控制器运行在部署宿主机，通过 Docker 执行真实操作。它独立于 Console 和 Gateway，公开只读访问者不能触发操作。默认不安装、不启动，不能在未授权的业务集群启用。

独立随机时间线覆盖临时 Worker 加入/正常退出、固定 Worker 重启、进程崩溃和短时暂停，以及非网关 Raft 副本重启/崩溃/暂停。不同时间线可以交叠；每个 Raft 组三名投票节点在一次副本扰动前必须全部可达、遥测新鲜且真实多数派检查通过，同组副本扰动锁持续至恢复确认。Worker 和另一套集群不受该锁串行限制。不会修改 Raft 成员配置，不会删除数据卷，不会操作清单外容器。

默认临时 Worker 的动作间隔为随机 8–24 秒，固定 Worker 为 16–48 秒，Raft 副本为 32–96 秒，均在上一动作完成后计时；故障持续 9–18 秒。恢复等待、Docker 操作与健康门槛会延长实际间隔，启动阶段也有错开的初始延迟，因此不是精确固定频率。`VIVID_REHEARSAL_INTERVAL` 可调节基准间隔，最小 3 秒。

在当前部署路径 `/srv/vivid-live` 安装：

```sh
install -d /srv/vivid-live/deploy/rehearsal
install -m 0644 controller.py /srv/vivid-live/deploy/rehearsal/controller.py
install -m 0644 vivid-rehearsal.service /etc/systemd/system/vivid-rehearsal.service
systemctl daemon-reload
systemctl enable --now vivid-rehearsal
journalctl -u vivid-rehearsal -f
```

修改频率：在 `/srv/vivid-live/deploy/rehearsal.env` 写入 `VIVID_REHEARSAL_INTERVAL=8` 后重启服务。

停止演练：`systemctl disable --now vivid-rehearsal`。服务正常退出和 `ExecStopPost` 都会恢复故障中的节点；进程异常中断会在下一次启动先读取 `/var/lib/vivid-rehearsal/recovery.json` 恢复，再开始新动作。恢复失败时保留日志和恢复记录，不继续注入新故障。控制器为运行期恢复记录执行 fsync；这些记录不是业务数据备份。

```sh
python3 -m unittest discover -s deploy/rehearsal -v
```

该测试验证并发、Raft 故障门槛和中断恢复，不执行 Docker。部署后还需检查服务日志、实际容器状态和真实网关返回值。演练日志记录成功/跳过/失败原因；控制台只显示框架实际观测的成员、可达性、选举和流量，不把演练计划写成已发生的集群事件。

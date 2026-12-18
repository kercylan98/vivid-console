import { t } from '@/i18n/locale';
import { Button } from '@/components/ui/Button';
import { ROLE_DEFINITIONS } from '@/config/rbac';
import { useAuth } from '@/store/auth-store';
import { AuditLogPanel } from './AuditLogPanel';
export function UsersView() {
 const {currentUser,isAuthenticated,setLoginModalOpen,verifiedEndpoint}=useAuth();
 return <div className="flex h-full flex-col gap-4 overflow-auto p-4">
  <section className="space-y-3 rounded-lg border p-4" style={{borderColor:'var(--border-subtle)',color:'var(--text-primary)'}}>
   <h2 className="font-semibold"> {t('当前访问身份与权限')} </h2>
   <p className="text-xs">{isAuthenticated ? `${currentUser.username} · ${ROLE_DEFINITIONS[currentUser.role].label}` : t('未登录 · 仅可访问显式开放的只读网关')}</p>
   {isAuthenticated && <p className="text-xs"> {t('验证网关：')} {verifiedEndpoint}  {t('· 授权集群：')} {currentUser.clusterScopes.join('、') || t('无')}</p>}
   <p className="text-xs" style={{color:'var(--text-muted)'}}> {t('身份、角色、集群范围和写入保护均由 Admin Gateway 验证。账号及令牌应在服务端身份系统配置；本地界面不签发凭据、不授予权限。')} </p>
   <Button onClick={()=>setLoginModalOpen(true)}>{isAuthenticated?t('重新验证凭据'):t('登录网关')}</Button>
  </section>
  <p className="text-xs" style={{color:'var(--text-muted)'}}> {t('下方为本浏览器会话的操作记录，不代表服务端完整审计日志。')} </p>
  <AuditLogPanel />
 </div>;
}

package billingexpr

import (
	"regexp"
	"strconv"

	"github.com/expr-lang/expr/ast"
	"github.com/expr-lang/expr/parser"
)

var publicDimension = regexp.MustCompile(`(?i)^(size|quality|generationConfig\.imageConfig\.imageSize|[1-9][0-9]{1,4}x[1-9][0-9]{1,4}|[1-8]K|auto|low|medium|high|standard|hd|Asia/Shanghai|UTC)$`)

type publicPriceLabels struct {
	tiers    int
	literals map[*ast.StringNode]bool
	private  bool
}

func (v *publicPriceLabels) Visit(node *ast.Node) {
	switch n := (*node).(type) {
	case *ast.CallNode:
		fn, ok := n.Callee.(*ast.IdentifierNode)
		if !ok {
			v.private = true
			return
		}
		switch fn.Value {
		case "tier":
			if len(n.Arguments) != 2 {
				v.private = true
				return
			}
			label, ok := n.Arguments[0].(*ast.StringNode)
			if !ok {
				v.private = true
				return
			}
			delete(v.literals, label)
			v.tiers++
			label.Value = "tier_" + strconv.Itoa(v.tiers)
		case "header", "u":
			// Request headers and plugin usage keys can identify a private contract.
			v.private = true
		}
	case *ast.StringNode:
		if !publicDimension.MatchString(n.Value) {
			v.literals[n] = true
		}
	case *ast.NilNode, *ast.IdentifierNode, *ast.IntegerNode, *ast.FloatNode, *ast.BoolNode, *ast.UnaryNode, *ast.BinaryNode, *ast.ConditionalNode:
		// Numeric token formulas and public request conditions.
	default:
		v.private = true
	}
}

// PublicModelPriceExpression returns a renderable price expression without administrative tier labels,
// free-text comments, headers, plugin-specific keys or private string values.
func PublicModelPriceExpression(expr string) string {
	if _, err := CompileFromCache(expr); err != nil {
		return ""
	}
	_, body := ParseExprVersion(expr)
	tree, err := parser.Parse(body)
	if err != nil {
		return ""
	}
	visitor := publicPriceLabels{literals: make(map[*ast.StringNode]bool)}
	ast.Walk(&tree.Node, &visitor)
	if visitor.private || len(visitor.literals) > 0 {
		return ""
	}
	public := tree.Node.String()
	if _, err = CompileFromCache(public); err != nil {
		return ""
	}
	return public
}

// The worked example from the Ink spec, typed.
// Free lines run in dependency order; the arrows make the countdown a flow.

square(n) = n × n
squares = square * 1..5
total = sum(squares)
total =
print "total is", total

@start n = 3
-> @loop n > 0 ?
-> print n
-> @dec n = n − 1
@dec -> @loop
@loop -no-> @done
@done print "liftoff"
